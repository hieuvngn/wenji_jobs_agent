import { adapterForJob, initialNavigateUrl } from "../adapters/registry";
import { ConfigError, NotFoundError } from "../errors";
import { recommendJobs } from "../matching/engine";
import { ensureFreshSync } from "../integration/website-sync";
import { APPLICATION_STATUSES, STATUS_LABELS, type ApplicationRecord, type ApplicationStatus, type JobPosting } from "../types";
import {
  createLlmClient,
  flagString,
  formatTable,
  jsonOutput,
  parsePositiveIntFlag,
  requireGateway,
  truncateText,
  type CliContext,
  type ParsedFlags,
} from "./common";

function recover(ctx: CliContext): void {
  const recovered = ctx.store.recoverStaleProcessing();
  for (const item of recovered) {
    ctx.info(
      `Recovered interrupted record ${item.ref} -> ${STATUS_LABELS[item.outcome === "pending" ? "pending" : "requires_action"]}`,
    );
  }
}

function scoreLabel(value: number | null): string {
  return value === null ? "n/a" : `${value}%`;
}

export async function recommendCommand(ctx: CliContext, flags: ParsedFlags): Promise<number> {
  const gateway = requireGateway(ctx);
  const sync = await ensureFreshSync({ config: ctx.config, secrets: ctx.secrets });
  if (sync.warning) ctx.info("Cảnh báo đồng bộ: " + sync.warning);
  const profile = await gateway.getCandidateProfile();
  const limit = parsePositiveIntFlag(flags, "limit", 15, 1, 100);
  const candidateLimit = parsePositiveIntFlag(flags, "candidate-limit", 150, 1, 200);
  const aiLimit = parsePositiveIntFlag(flags, "ai-limit", 10, 0, 100);
  const minScore = Number(flagString(flags, "min-score") ?? 0);
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) {
    throw new ConfigError("Option --min-score must be a number between 0 and 100.");
  }
  const llm = createLlmClient(ctx.config);
  const noAi = flags["no-ai"] === true;
  const useAi = flags.ai === true ? true : !noAi && Boolean(llm);
  if (flags.ai === true && !llm) {
    throw new ConfigError("--ai requires an LLM API key (enter one in Settings or set JOB_AGENT_LLM_API_KEY).");
  }
  const jobs = await gateway.listJobs({
    query: flagString(flags, "query"),
    source: flagString(flags, "source"),
    location: flagString(flags, "location"),
    limit: candidateLimit,
  });
  if (jobs.length === 0) {
    ctx.out("No active listings matched.");
    return 0;
  }
  const warnings: string[] = [];
  const results = await recommendJobs(jobs, profile, {
    llm: useAi ? llm ?? undefined : undefined,
    model: ctx.config.llm.matchModel,
    useAi,
    aiLimit,
    minScore,
    limit,
    onWarning: (message) => warnings.push(message),
  });
  ctx.store.recordMatches(results);
  for (const warning of warnings) ctx.info(warning);
  if (ctx.json) {
    ctx.out(jsonOutput({ method: useAi ? "ai+deterministic" : "deterministic", warnings, results }));
    return 0;
  }
  if (results.length === 0) {
    ctx.out(`No jobs above min score ${minScore}.`);
    return 0;
  }
  const rows = results.map((result) => [
    String(result.bestScore),
    result.ai ? `AI ${result.ai.score}/5` : scoreLabel(result.deterministic.skillScore),
    result.source,
    truncateText(result.title, 42),
    truncateText(result.company, 26),
    truncateText(
      result.ai?.reason ??
        (result.deterministic.missingRequired.length > 0
          ? `Missing: ${result.deterministic.missingRequired.join(", ")}`
          : result.deterministic.matchedSkills.slice(0, 5).join(", ")),
      60,
    ),
  ]);
  ctx.out(formatTable(["SCORE", "METHOD", "SOURCE", "TITLE", "COMPANY", "WHY"], rows));
  ctx.out(
    `\nEvaluated ${jobs.length} active listing(s)${useAi ? ` (AI scored top ${Math.min(aiLimit, jobs.length)})` : " (deterministic only)"}. Stored ${results.length} match result(s).`,
  );
  ctx.out('Next: "job-agent select <listingId>" to queue a job.');
  return 0;
}

export async function selectCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  recover(ctx);
  const gateway = requireGateway(ctx);
  if (positionals.length === 0) throw new ConfigError("Usage: job-agent select <listingId> [<listingId>...]");
  const inputs: Array<{ job: JobPosting; platform: string; applyUrl: string }> = [];
  const errors: Array<{ ref: string; error: string }> = [];
  for (const id of positionals) {
    const job = await gateway.getJob(id);
    if (!job) {
      errors.push({ ref: id, error: "listing not found" });
      continue;
    }
    if (job.lifecycleStatus !== "ACTIVE") {
      errors.push({ ref: id, error: `listing is ${job.lifecycleStatus}, not ACTIVE` });
      continue;
    }
    const adapter = adapterForJob(job);
    inputs.push({ job, platform: adapter.id, applyUrl: initialNavigateUrl(job) });
  }
  const result = inputs.length > 0 ? ctx.store.selectJobs(inputs) : { selected: [], duplicates: [] };
  if (ctx.json) {
    ctx.out(
      jsonOutput({
        selected: result.selected.map((record) => ({ ref: record.id, status: record.status, title: record.job.title, company: record.job.company })),
        duplicates: result.duplicates,
        errors,
      }),
    );
  } else {
    for (const record of result.selected) {
      ctx.out(`Selected (Pending): ${record.id} — ${record.job.title} @ ${record.job.company} [${record.platform}]`);
    }
    for (const duplicate of result.duplicates) {
      ctx.out(`Duplicate skipped: ${duplicate.ref} (${duplicate.reason}; existing ${duplicate.existingRef})`);
    }
    for (const error of errors) ctx.out(`Error: ${error.ref}: ${error.error}`);
  }
  return errors.length > 0 && result.selected.length === 0 ? 1 : 0;
}

export async function skipCommand(ctx: CliContext, positionals: string[], flags: ParsedFlags): Promise<number> {
  recover(ctx);
  if (positionals.length === 0) throw new ConfigError("Usage: job-agent skip <jobRef> [<jobRef>...] [--reason text]");
  const reason = flagString(flags, "reason") ?? "user_skipped";
  let outcomes = ctx.store.skipJobs(positionals, reason);
  const notFound = outcomes.filter((item) => item.outcome === "not_found").map((item) => item.ref);
  if (notFound.length > 0) {
    for (const ref of notFound) {
      const job = await ctx.gateway.getJob(ref);
      if (!job) continue;
      const adapter = adapterForJob(job);
      ctx.store.selectJobs([{ job, platform: adapter.id, applyUrl: initialNavigateUrl(job) }]);
    }
    const retried = ctx.store.skipJobs(notFound, reason);
    outcomes = [...outcomes.filter((item) => item.outcome !== "not_found"), ...retried];
  }
  if (ctx.json) {
    ctx.out(jsonOutput({ outcomes }));
  } else {
    for (const outcome of outcomes) {
      if (outcome.outcome === "skipped") ctx.out(`Skipped: ${outcome.ref} (${reason})`);
      else if (outcome.outcome === "unchanged") ctx.out(`Already skipped: ${outcome.ref}`);
      else if (outcome.outcome === "protected") ctx.out(`Not skipped: ${outcome.ref} — ${outcome.message ?? "protected"}`);
      else ctx.out(`Not found in queue: ${outcome.ref}`);
    }
  }
  return outcomes.some((item) => item.outcome === "not_found") ? 1 : 0;
}

export async function queueCommand(ctx: CliContext, flags: ParsedFlags): Promise<number> {
  recover(ctx);
  const statusFilter = flagString(flags, "status") as ApplicationStatus | undefined;
  if (statusFilter && !(APPLICATION_STATUSES as string[]).includes(statusFilter)) {
    throw new ConfigError(`Unknown status "${statusFilter}". Use one of: ${APPLICATION_STATUSES.join(", ")}`);
  }
  const all = ctx.store.listApplications();
  const applications = statusFilter ? all.filter((item) => item.status === statusFilter) : all;
  if (ctx.json) {
    ctx.out(jsonOutput({ applications }));
    return 0;
  }
  if (applications.length === 0) {
    ctx.out(statusFilter ? `No applications with status ${STATUS_LABELS[statusFilter]}.` : "Queue is empty. Use \"job-agent select <listingId>\" or browse with \"job-agent jobs list\".");
    return 0;
  }
  const order: Record<ApplicationStatus, number> = {
    processing: 0,
    requires_action: 1,
    pending: 2,
    applied: 3,
    failed: 4,
    skipped: 5,
  };
  const sorted = [...applications].sort((left, right) => order[left.status] - order[right.status] || right.updatedAt.localeCompare(left.updatedAt));
  const rows = sorted.map((record) => [
    record.id,
    STATUS_LABELS[record.status],
    record.platform,
    truncateText(record.job.title, 40),
    truncateText(record.job.company, 24),
    record.reason ?? "",
    record.updatedAt.slice(0, 16).replace("T", " "),
  ]);
  ctx.out(formatTable(["JOB REF", "STATUS", "PLATFORM", "TITLE", "COMPANY", "REASON", "UPDATED"], rows));
  const counts = new Map<ApplicationStatus, number>();
  for (const record of all) counts.set(record.status, (counts.get(record.status) ?? 0) + 1);
  ctx.out(
    `\n${APPLICATION_STATUSES.filter((status) => counts.has(status))
      .map((status) => `${STATUS_LABELS[status]}: ${counts.get(status)}`)
      .join(" | ")}`,
  );
  return 0;
}

function describeApplication(record: ApplicationRecord): string[] {
  const lines: string[] = [];
  lines.push(`Job ref: ${record.id}`);
  lines.push(`Status: ${STATUS_LABELS[record.status]}`);
  lines.push(`Platform: ${record.platform}`);
  lines.push(`Job: ${record.job.title} @ ${record.job.company}${record.job.location ? ` (${record.job.location})` : ""}`);
  lines.push(`Source: ${record.job.source} | URL: ${record.job.url}`);
  lines.push(`Apply URL: ${record.job.applyUrl}`);
  lines.push(`Created: ${record.createdAt} | Updated: ${record.updatedAt}`);
  if (record.startedAt) lines.push(`Started: ${record.startedAt}`);
  if (record.finishedAt) lines.push(`Finished: ${record.finishedAt}`);
  if (record.submitAttemptedAt) lines.push(`Submit attempted: ${record.submitAttemptedAt} (attempts: ${record.submitAttempts})`);
  if (record.dryRun) lines.push("Dry run: yes (nothing was sent)");
  if (record.steps !== undefined) lines.push(`Form steps: ${record.steps}`);
  if (record.cvUsed) lines.push(`CV used: ${record.cvUsed.label} [${record.cvUsed.kind}] sha256=${record.cvUsed.sha256} path=${record.cvUsed.sourcePath}`);
  if (record.reason) lines.push(`Reason: ${record.reason}`);
  if (record.error) lines.push(`Message: ${record.error}`);
  if (record.notes) lines.push(`Notes: ${record.notes}`);
  if (record.confirmation) {
    lines.push("Confirmation / proof:");
    lines.push(`  verdict: ${record.confirmation.verdict}`);
    lines.push(`  evidence: ${record.confirmation.evidence}`);
    lines.push(`  final URL: ${record.confirmation.finalUrl}`);
    lines.push(`  screenshot: ${record.confirmation.screenshotPath || "(none)"}`);
    lines.push(`  checked at: ${record.confirmation.checkedAt}`);
    if (record.confirmation.pageTextExcerpt) {
      lines.push(`  page excerpt: ${truncateText(record.confirmation.pageTextExcerpt.replace(/\s+/g, " "), 300)}`);
    }
  }
  if (record.history.length > 0) {
    lines.push("History:");
    for (const entry of record.history) {
      lines.push(`  ${entry.at} ${entry.from ?? "∅"} -> ${entry.to}${entry.reason ? ` [${entry.reason}]` : ""}${entry.note ? ` (${truncateText(entry.note, 160)})` : ""}`);
    }
  }
  return lines;
}

export async function statusCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  recover(ctx);
  const ref = positionals[0];
  if (ref) {
    const record = ctx.store.getApplication(ref);
    if (!record) throw new NotFoundError(`No application record found for "${ref}". See "job-agent queue".`);
    if (ctx.json) {
      ctx.out(jsonOutput(record));
    } else {
      ctx.out(describeApplication(record).join("\n"));
    }
    return 0;
  }
  const all = ctx.store.listApplications();
  if (ctx.json) {
    ctx.out(jsonOutput({ applications: all }));
    return 0;
  }
  if (all.length === 0) {
    ctx.out("No application records yet.");
    return 0;
  }
  ctx.out(all.flatMap((record) => [...describeApplication(record), ""]).join("\n").trim());
  return 0;
}
