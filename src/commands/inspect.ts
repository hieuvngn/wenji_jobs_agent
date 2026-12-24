import fs from "node:fs";
import { firefox } from "playwright";
import { hasLlmConfig, isPackagedRuntime } from "../config";
import { ConfigError, NotFoundError } from "../errors";
import { loadAtsPlugins } from "../adapters/ats";
import { adapterForJob, listAdapters } from "../adapters/registry";
import { loadAnswers, setAnswer, unsetAnswer } from "../integration/answers";
import { prepareCvAttachment } from "../integration/cv";
import { checkSiteReachable, getAccountStatus } from "../integration/website-sync";
import { evaluateDeterministic } from "../matching/engine";
import { browserLabel } from "../browser/session";
import { hasBundledHeadlessShell, resolveBrowserBinary } from "../browser/resolver";
import { BROWSER_ENGINES, type CandidateProfile } from "../types";
import {
  formatTable,
  jsonOutput,
  parsePositiveIntFlag,
  requireGateway,
  truncateText,
  type CliContext,
  type ParsedFlags,
} from "./common";

type Check = { name: string; status: "ok" | "warn" | "fail"; detail: string };

function cvSummary(profile: CandidateProfile): string {
  if (profile.resumeDocuments.length > 0) {
    const doc = profile.resumeDocuments[0]!;
    return `resume document "${doc.title || doc.id}" v${doc.currentVersion} (${doc.language})${profile.pdfExports.length > 0 ? `; ${profile.pdfExports.length} PDF export(s)` : "; PDF will be rendered on demand"}`;
  }
  if (profile.cvBase) {
    return `CV base v${profile.cvBase.version} (${profile.cvBase.kind}, ${profile.cvBase.language}; ${profile.cvBase.content.length} chars)`;
  }
  return "none";
}

export type DoctorOptions = { skipSiteProbe?: boolean };

export async function doctorCommand(ctx: CliContext, options: DoctorOptions = {}): Promise<number> {
  const checks: Check[] = [];
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "node",
    status: nodeMajor >= 22 ? "ok" : "fail",
    detail: `v${process.versions.node} (need >= 22.13)`,
  });
  try {
    fs.accessSync(ctx.config.homeDir, fs.constants.W_OK);
    checks.push({ name: "home", status: "ok", detail: ctx.config.homeDir });
  } catch {
    checks.push({ name: "home", status: "fail", detail: `${ctx.config.homeDir} is not writable` });
  }

  if (options.skipSiteProbe) {
    checks.push({
      name: "site",
      status: "warn",
      detail: "Chưa kiểm tra trực tuyến trong giao diện; chạy `job-agent doctor` để kiểm tra kết nối website.",
    });
  } else {
    const site = await checkSiteReachable(ctx.config.siteUrl);
    checks.push({ name: "site", status: site.ok ? "ok" : "fail", detail: site.detail });
  }
  const status = getAccountStatus({ config: ctx.config, secrets: ctx.secrets });
  if (!status.hasToken && !status.account)
    checks.push({ name: "account", status: "warn", detail: "Chưa đồng bộ website; chạy `job-agent account login`" });
  else
    checks.push({
      name: "account",
      status: status.hasToken && status.account ? "ok" : "warn",
      detail: `${status.account?.email ?? "(chưa rõ)"} — ${status.jobCount} job(s), synced ${status.syncedAt ?? "never"}${status.stale ? " (stale)" : ""}`,
    });

  if (hasLlmConfig(ctx.config)) {
    checks.push({
      name: "llm",
      status: "ok",
      detail: `key configured (presence only, not validated against the provider); provider=${ctx.config.llm.provider} (${ctx.config.llm.apiFormat}), model=${ctx.config.llm.model}, matchModel=${ctx.config.llm.matchModel}, baseUrl=${ctx.config.llm.baseUrl}`,
    });
  } else {
    checks.push({
      name: "llm",
      status: "warn",
      detail: "No LLM API key configured (deterministic matching works; auto-apply needs a key entered in Settings or JOB_AGENT_LLM_API_KEY)",
    });
  }

  const browserResolution = resolveBrowserBinary(ctx.config.browser.engine, {
    configuredPath: ctx.config.browser.executablePath,
  });
  const browserDetailParts = [
    `${browserLabel(ctx.config.browser.engine)} (${ctx.config.browser.engine})`,
    `source=${browserResolution.source ?? "none"}`,
    `path=${browserResolution.path ?? "—"}`,
    `profile=${ctx.config.browser.profileDir}`,
  ];
  if (browserResolution.invalidManualPath) {
    browserDetailParts.push(`invalidManualPath=${browserResolution.invalidManualPath}`);
  }
  checks.push({
    name: "browser",
    status: browserResolution.path ? "ok" : "fail",
    detail: browserDetailParts.join(", "),
  });

  let firefoxPath = "";
  try {
    firefoxPath = firefox.executablePath();
  } catch {
    firefoxPath = "";
  }
  if (firefoxPath && fs.existsSync(firefoxPath)) {
    checks.push({ name: "firefox", status: "ok", detail: `Playwright Firefox at ${firefoxPath}` });
  } else {
    checks.push({
      name: "firefox",
      status: "fail",
      detail: isPackagedRuntime()
        ? "Trình duyệt Firefox đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs."
        : 'Playwright Firefox is not installed. Run "npx playwright install firefox" in job-agent/.',
    });
  }

  if (isPackagedRuntime()) {
    const hasHeadlessShell = hasBundledHeadlessShell();
    checks.push({
      name: "cv-pdf",
      status: hasHeadlessShell ? "ok" : "fail",
      detail: hasHeadlessShell
        ? `Chromium headless shell at ${process.env.PLAYWRIGHT_BROWSERS_PATH}`
        : "Chromium headless shell đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs.",
    });
  }

  for (const engine of BROWSER_ENGINES) {
    if (engine === "firefox") continue;
    const auto = resolveBrowserBinary(engine, { configuredPath: null });
    checks.push({
      name: engine,
      status: auto.path ? "ok" : "warn",
      detail: auto.path
        ? `${browserLabel(engine)} auto-detected at ${auto.path}`
        : `${browserLabel(engine)} not detected; install it or set executable path in Settings → Browser.`,
    });
  }

  try {
    const plugins = loadAtsPlugins();
    checks.push({
      name: "adapters",
      status: "ok",
      detail: `${listAdapters().length - 1} platform adapters + generic; ${plugins.filter((p) => !p.always).length} ATS plugins + ${plugins.filter((p) => p.always).length} universal`,
    });
  } catch (error) {
    checks.push({ name: "adapters", status: "fail", detail: (error as Error).message });
  }

  checks.push({
    name: "limits",
    status: "ok",
    detail: `${ctx.config.maxApplicationsPerHour}/hour, ${ctx.config.maxApplicationsPerDay}/day; autoSubmit=${ctx.config.autoSubmit}; maxFormSteps=${ctx.config.maxFormSteps}`,
  });

  if (ctx.json) {
    ctx.out(jsonOutput({ ok: checks.every((check) => check.status !== "fail"), checks }));
  } else {
    for (const check of checks) {
      const badge = check.status === "ok" ? "[ok]  " : check.status === "warn" ? "[warn]" : "[fail]";
      ctx.out(`${badge} ${check.name}: ${check.detail}`);
    }
  }
  return checks.some((check) => check.status === "fail") ? 1 : 0;
}

export async function jobsListCommand(ctx: CliContext, flags: ParsedFlags): Promise<number> {
  const gateway = requireGateway(ctx);
  const limit = parsePositiveIntFlag(flags, "limit", 20, 1, 100);
  const offset = parsePositiveIntFlag(flags, "offset", 0, 0, 1_000_000);
  const query = typeof flags.query === "string" ? flags.query : undefined;
  const source = typeof flags.source === "string" ? flags.source : undefined;
  const location = typeof flags.location === "string" ? flags.location : undefined;
  const jobs = await gateway.listJobs({ query, source, location, limit, offset });
  if (ctx.json) {
    const total = await gateway.countJobs({ query, source, location });
    ctx.out(jsonOutput({ jobs, total, limit, offset }));
    return 0;
  }
  if (jobs.length === 0) {
    ctx.out("No active listings matched.");
    return 0;
  }
  const rows = jobs.map((job) => [
    job.id,
    job.source,
    truncateText(job.title, 48),
    truncateText(job.company, 28),
    truncateText(job.location ?? "-", 24),
    job.postedAt ? job.postedAt.slice(0, 10) : "-",
  ]);
  ctx.out(formatTable(["LISTING ID", "SOURCE", "TITLE", "COMPANY", "LOCATION", "POSTED"], rows));
  ctx.out(`\n${jobs.length} listing(s). Next: "job-agent jobs show <listingId>" or "job-agent select <listingId>".`);
  return 0;
}

export async function jobsShowCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  const gateway = requireGateway(ctx);
  const id = positionals[0];
  if (!id) throw new ConfigError("Usage: job-agent jobs show <listingId>");
  const job = await gateway.getJob(id);
  if (!job) throw new NotFoundError(`Listing not found: ${id}`);
  let deterministic = null;
  try {
    const profile = await gateway.getCandidateProfile();
    deterministic = evaluateDeterministic(job, profile);
  } catch {
    deterministic = null;
  }
  if (ctx.json) {
    ctx.out(jsonOutput({ job, deterministic }));
    return 0;
  }
  const adapter = adapterForJob(job);
  ctx.out(`Listing: ${job.id}`);
  ctx.out(`Source: ${job.source} (${adapter.label}, support ${adapter.supportLevel})`);
  ctx.out(`Title: ${job.title}`);
  ctx.out(`Company: ${job.company}`);
  ctx.out(`Location: ${job.location ?? "-"}`);
  ctx.out(`URL: ${job.url}`);
  ctx.out(`Posted: ${job.postedAt ?? "-"} | Valid through: ${job.validThrough ?? "-"} | Status: ${job.lifecycleStatus}`);
  if (job.salary !== null && job.salary !== undefined) ctx.out(`Salary: ${JSON.stringify(job.salary)}`);
  if (deterministic) {
    ctx.out(`\nDeterministic skill match: ${deterministic.skillScore === null ? "n/a (no recognized requirements)" : `${deterministic.skillScore}%`}`);
    if (deterministic.matchedSkills.length > 0) ctx.out(`  Matched: ${deterministic.matchedSkills.join(", ")}`);
    if (deterministic.missingRequired.length > 0) ctx.out(`  Missing required: ${deterministic.missingRequired.join(", ")}`);
    if (deterministic.missingPreferred.length > 0) ctx.out(`  Missing preferred: ${deterministic.missingPreferred.join(", ")}`);
  }
  for (const [label, text] of [
    ["Description", job.jdDescription ?? job.description],
    ["Requirements", job.jdRequirements],
    ["Benefits", job.jdBenefits],
  ] as const) {
    if (text?.trim()) {
      ctx.out(`\n--- ${label} ---\n${truncateText(text.trim(), 4000)}`);
    }
  }
  return 0;
}

export async function profileShowCommand(ctx: CliContext): Promise<number> {
  const gateway = requireGateway(ctx);
  const profile = await gateway.getCandidateProfile();
  const summary = {
    ownerUserId: profile.ownerUserId,
    email: profile.email,
    name: profile.name,
    targetRole: profile.targetRole,
    targetLocation: profile.targetLocation,
    desiredSalary: profile.desiredSalary,
    active: profile.active,
    profileVersion: profile.profileVersion,
    cvLanguage: profile.cvLanguage,
    skills: {
      total: profile.skills.length,
      confirmed: profile.skills.filter((skill) => skill.confirmed).length,
      items: profile.skills,
    },
    cvBase: profile.cvBase
      ? {
          id: profile.cvBase.id,
          version: profile.cvBase.version,
          kind: profile.cvBase.kind,
          language: profile.cvBase.language,
          contentChars: profile.cvBase.content.length,
          hasOriginalPdf: Boolean(profile.cvBase.originalObjectKey),
        }
      : null,
    resumeDocuments: profile.resumeDocuments.map((doc) => ({
      id: doc.id,
      title: doc.title,
      language: doc.language,
      templateId: doc.templateId,
      currentVersion: doc.currentVersion,
      updatedAt: doc.updatedAt,
    })),
    pdfExports: profile.pdfExports.length,
    cvTextChars: profile.cvText?.length ?? 0,
  };
  if (ctx.json) {
    ctx.out(jsonOutput(summary));
    return 0;
  }
  ctx.out(`Candidate: ${profile.name ?? "(no name)"} <${profile.email ?? profile.ownerUserId}>`);
  ctx.out(`Target role: ${profile.targetRole ?? "(unset)"}`);
  ctx.out(`Preferred location: ${profile.targetLocation ?? "(unset)"}`);
  ctx.out(`Desired salary: ${profile.desiredSalary ?? "(unset)"}`);
  ctx.out(`Profile active: ${profile.active} (v${profile.profileVersion})`);
  const confirmed = profile.skills.filter((skill) => skill.confirmed);
  ctx.out(`Confirmed skills (${confirmed.length}/${profile.skills.length}): ${confirmed.map((skill) => skill.label).join(", ") || "(none)"}`);
  ctx.out(`CV: ${cvSummary(profile)}`);
  if (profile.resumeDocuments.length > 0) {
    ctx.out("Resume documents:");
    for (const doc of profile.resumeDocuments) {
      ctx.out(`  - ${doc.id}  "${doc.title}" v${doc.currentVersion} [${doc.language}/${doc.templateId}] updated ${doc.updatedAt}`);
    }
  }
  ctx.out(`CV text available for matching: ${profile.cvText?.length ?? 0} chars`);
  return 0;
}

export async function cvPrepareCommand(ctx: CliContext, flags: ParsedFlags): Promise<number> {
  const gateway = requireGateway(ctx);
  const profile = await gateway.getCandidateProfile();
  const attachment = await prepareCvAttachment({
    profile,
    cvDir: ctx.config.cvDir,
    cvObjectsDir: ctx.config.syncObjectsDir,
    overridePath: typeof flags.file === "string" ? flags.file : undefined,
    documentId: typeof flags.doc === "string" ? flags.doc : undefined,
  });
  if (ctx.json) {
    ctx.out(jsonOutput(attachment));
    return 0;
  }
  ctx.out(`CV prepared: ${attachment.path}`);
  ctx.out(`kind=${attachment.kind} label=${attachment.label} sha256=${attachment.sha256}`);
  return 0;
}

export async function answersCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  const [action, key, ...rest] = positionals;
  if (!action || action === "list") {
    const answers = loadAnswers(ctx.config.answersPath);
    if (ctx.json) {
      ctx.out(jsonOutput({ answers }));
    } else if (Object.keys(answers).length === 0) {
      ctx.out("No saved answers. Add one with: job-agent answers set <key> <value>");
    } else {
      for (const [name, value] of Object.entries(answers)) ctx.out(`${name}: ${value}`);
    }
    return 0;
  }
  if (action === "set") {
    if (!key || rest.length === 0) throw new ConfigError("Usage: job-agent answers set <key> <value>");
    setAnswer(ctx.config.answersPath, key, rest.join(" "));
    ctx.out(`Saved answer "${key}".`);
    return 0;
  }
  if (action === "unset") {
    if (!key) throw new ConfigError("Usage: job-agent answers unset <key>");
    const removed = unsetAnswer(ctx.config.answersPath, key);
    ctx.out(removed ? `Removed answer "${key}".` : `Answer "${key}" was not set.`);
    return 0;
  }
  throw new ConfigError("Usage: job-agent answers [list | set <key> <value> | unset <key>]");
}

export async function secretsCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  const [action, name, ...rest] = positionals;
  if (!action || action === "list") {
    const names = ctx.secrets.listNames();
    if (ctx.json) ctx.out(jsonOutput({ names }));
    else ctx.out(names.length > 0 ? names.join("\n") : "No secrets stored.");
    return 0;
  }
  if (action === "set") {
    if (!name || rest.length === 0) throw new ConfigError("Usage: job-agent secrets set <name> <value>");
    ctx.secrets.set(name, rest.join(" "));
    ctx.out(`Stored secret "${name}" (encrypted).`);
    return 0;
  }
  if (action === "unset") {
    if (!name) throw new ConfigError("Usage: job-agent secrets unset <name>");
    const removed = ctx.secrets.unset(name);
    ctx.out(removed ? `Removed secret "${name}".` : `Secret "${name}" was not stored.`);
    return 0;
  }
  throw new ConfigError("Usage: job-agent secrets [list | set <name> <value> | unset <name>]");
}

export async function platformsCommand(ctx: CliContext): Promise<number> {
  const adapters = listAdapters().map((adapter) => ({
    id: adapter.id,
    label: adapter.label,
    sources: adapter.sources,
    hosts: adapter.hosts,
    supportLevel: adapter.supportLevel,
    requiresLogin: adapter.requiresLogin,
    manualOnly: Boolean(adapter.manualOnly),
    verification: adapter.verification,
    notes: adapter.notes,
  }));
  if (ctx.json) {
    ctx.out(jsonOutput({ adapters }));
    return 0;
  }
  const rows = adapters.map((adapter) => [
    adapter.id,
    adapter.supportLevel,
    adapter.manualOnly ? "manual" : adapter.requiresLogin === true ? "login" : adapter.requiresLogin === "unknown" ? "?" : "no",
    adapter.verification,
    adapter.hosts.join(",") || "-",
  ]);
  ctx.out(formatTable(["ADAPTER", "LEVEL", "LOGIN", "VERIFICATION", "HOSTS"], rows));
  return 0;
}
