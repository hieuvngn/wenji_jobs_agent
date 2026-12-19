import { adapterById, adapterForJob, adapterForUrl, listAdapters, loginUrlFor, resolveApplyUrl } from "../adapters/registry";
import { BrowserSession, browserLabel } from "../browser/session";
import { runApplications } from "../engine/application-runner";
import { ensureFreshSync } from "../integration/website-sync";
import { ConfigError, NotFoundError } from "../errors";
import {
  askYesNo,
  flagBool,
  flagInt,
  flagString,
  jsonOutput,
  waitForEnter,
  type CliContext,
  type ParsedFlags,
} from "./common";

export async function applyCommand(ctx: CliContext, positionals: string[], flags: ParsedFlags): Promise<number> {
  const abort = new AbortController();
  let interrupted = false;
  const onSigint = () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    abort.abort();
    console.error("\nCancelling after the current step... (press Ctrl+C once more to force quit)");
  };
  process.on("SIGINT", onSigint);
  const dryRun = flagBool(flags, "dry-run") || ctx.config.dryRun;
  try {
    const sync = await ensureFreshSync({ config: ctx.config, secrets: ctx.secrets });
    if (sync.warning) ctx.info("Cảnh báo đồng bộ: " + sync.warning);
    const result = await runApplications(ctx, {
      refs: positionals,
      all: flagBool(flags, "all"),
      dryRun,
      autoSubmit: flagBool(flags, "auto-submit") || ctx.config.autoSubmit,
      allowResubmit: flagBool(flags, "allow-resubmit"),
      max: flagInt(flags, "max"),
      cvPath: flagString(flags, "cv"),
      documentId: flagString(flags, "doc"),
      signal: abort.signal,
      traceToFile:
        process.env.JOB_AGENT_TRACE === "1" || process.env.JOB_AGENT_TRACE === "true" || dryRun,
      onEvent: (event) => {
        if (event.type === "info") ctx.info(event.message);
      },
      confirmSubmit: async ({ job, report }) => {
        const message = [
          "",
          "Form is ready to submit:",
          `  Job: ${job.title} at ${job.company}`,
          `  Submit control: ${report.submitSelector ?? "(none)"}${report.submitFrame?.length ? ` in ${report.submitFrame.join(" >> ")}` : ""}`,
          `  Summary: ${report.summary.slice(0, 1500)}`,
          "",
        ].join("\n");
        ctx.info(message);
        return askYesNo("Submit this application?");
      },
    });
    if (ctx.json) ctx.out(jsonOutput({ results: result.results }));
    return result.exitCode;
  } finally {
    process.removeListener("SIGINT", onSigint);
  }
}

export async function loginCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  const target = positionals[0];
  if (!target) {
    throw new ConfigError(
      `Usage: job-agent login <platform>\nPlatforms: ${listAdapters()
        .filter((adapter) => adapter.id !== "generic")
        .map((adapter) => adapter.id)
        .join(", ")}`,
    );
  }
  const adapter = adapterById(target) ?? adapterForUrl(target);
  if (!adapter) {
    throw new ConfigError(
      `Unknown platform "${target}". Known platforms: ${listAdapters()
        .filter((item) => item.id !== "generic")
        .map((item) => item.id)
        .join(", ")}`,
    );
  }
  const url = loginUrlFor(adapter);
  if (!url) throw new ConfigError(`No login URL is known for ${adapter.id}. Use "job-agent open <jobRef>" instead.`);
  const label = browserLabel(ctx.config.browser.engine);
  const browser = await BrowserSession.open({
    engine: ctx.config.browser.engine,
    profileDir: ctx.config.browser.profileDir,
    executablePath: ctx.config.browser.executablePath,
  });
  try {
    const page = await browser.goto(url);
    ctx.info(`Opened ${page.url} in visible ${label} (title: ${page.title || "-"}).`);
    ctx.info(
      `Sign in manually in the ${label} window. The tool never types passwords or solves CAPTCHA. The session is stored in the persistent ${label} profile.`,
    );
    await waitForEnter("Press Enter here after you have finished signing in... ");
    ctx.info(`Login session saved in the ${label} profile.`);
  } finally {
    await browser.close();
  }
  return 0;
}

export async function openCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  const ref = positionals[0];
  if (!ref) throw new ConfigError("Usage: job-agent open <jobRef>");
  let url: string | null = null;
  const record = ctx.store.getApplication(ref);
  if (record) {
    url = record.job.url;
  } else {
    const job = await ctx.gateway.getJob(ref);
    if (job) url = resolveApplyUrl(job, adapterForJob(job));
  }
  if (!url) throw new NotFoundError(`No job found for "${ref}". Use a listing ID from "job-agent jobs list" or a job ref from "job-agent queue".`);
  const label = browserLabel(ctx.config.browser.engine);
  const browser = await BrowserSession.open({
    engine: ctx.config.browser.engine,
    profileDir: ctx.config.browser.profileDir,
    executablePath: ctx.config.browser.executablePath,
  });
  try {
    const page = await browser.goto(url);
    ctx.info(`Opened ${page.url} in visible ${label} (title: ${page.title || "-"}).`);
    ctx.info("Manual-assisted mode: complete the page yourself (login, CAPTCHA, form, submission). Nothing is submitted by this command.");
    await waitForEnter("Press Enter here when you are done to close the browser... ");
  } finally {
    await browser.close();
  }
  return 0;
}
