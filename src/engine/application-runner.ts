import path from "node:path";
import { adapterForJob, initialNavigateUrl } from "../adapters/registry";
import { BrowserToolbox } from "../browser/tools";
import { BrowserSession, type BrowserOpenOptions } from "../browser/session";
import type { CliContext } from "../commands/common";
import { delay, requireGateway } from "../commands/common";
import { CancelledError, ConfigError, NotFoundError, RateLimitError } from "../errors";
import { formatAnswersText, loadAnswers, mergeAnswers } from "../integration/answers";
import { localProfileAnswerOverrides, loadLocalProfile, localProfilePath } from "../store/local-profile";
import { prepareCvAttachment } from "../integration/cv";
import { createLlmClientFromConfig, type LlmClient } from "../matching/llm";
import { appendRedactedLog } from "../store/secrets";
import type {
  ApplicationRecord,
  ApplicationStatus,
  ConfirmationProof,
  CvAttachment,
  JobPosting,
  RuntimeConfig,
} from "../types";
import { STATUS_LABELS } from "../types";
import { applyJob, type ApplyResult } from "./apply";
import type { FinishReport } from "./form-filler";

export type ConfirmSubmitRequest = {
  ref: string;
  job: JobPosting;
  report: FinishReport;
  cv: CvAttachment;
};

export type ApplicationRunEvent =
  | { type: "info"; message: string }
  | { type: "recovered"; ref: string; outcome: "pending" | "requires_action" }
  | {
      type: "job_started";
      index: number;
      total: number;
      ref: string;
      title: string;
      company: string;
      platform: string;
      dryRun: boolean;
    }
  | {
      type: "job_skipped";
      ref: string;
      reason: string;
      summary: string;
    }
  | { type: "log"; ref: string | null; line: string }
  | { type: "confirm_request"; ref: string; job: { title: string; company: string }; report: FinishReport }
  | { type: "confirm_resolved"; ref: string; approved: boolean }
  | {
      type: "job_finished";
      ref: string;
      status: ApplicationStatus | "cancelled";
      reason?: string;
      summary: string;
      confirmation?: ConfirmationProof | null;
      screenshotPath?: string | null;
      steps?: number;
      platform?: string;
      skipped?: boolean;
    }
  | { type: "run_finished"; exitCode: number; results: Array<Record<string, unknown>>; cancelled: boolean };

export type ApplicationRunDeps = {
  openBrowser?: (options: BrowserOpenOptions) => Promise<BrowserSession>;
  createLlm?: (config: RuntimeConfig) => LlmClient;
  applyJobFn?: typeof applyJob;
};

export type ApplicationRunOptions = {
  refs?: string[];
  all?: boolean;
  dryRun?: boolean;
  autoSubmit?: boolean;
  allowResubmit?: boolean;
  max?: number;
  cvPath?: string;
  documentId?: string;
  signal?: AbortSignal;
  traceToFile?: boolean;
  emitLogs?: boolean;
  onEvent?: (event: ApplicationRunEvent) => void;
  confirmSubmit: (request: ConfirmSubmitRequest) => Promise<boolean>;
};

export type ApplicationRunResult = {
  exitCode: number;
  results: Array<Record<string, unknown>>;
};

function safeLogName(ref: string): string {
  return ref.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 100) || "trace";
}

function snapshotToJob(record: ApplicationRecord): JobPosting {
  const snapshot = record.job;
  return {
    id: snapshot.listingId ?? record.id,
    listingId: snapshot.listingId,
    jobId: snapshot.jobId,
    source: snapshot.source,
    externalId: snapshot.externalId,
    url: snapshot.url,
    title: snapshot.title,
    company: snapshot.company,
    location: snapshot.location,
    description: null,
    jdDescription: null,
    jdRequirements: null,
    jdBenefits: null,
    salary: snapshot.salary,
    postedAt: snapshot.postedAt,
    validThrough: snapshot.validThrough,
    lifecycleStatus: "ACTIVE",
  };
}

/**
 * Shared application loop used by both the CLI (`job-agent apply`) and the
 * local UI. It owns target resolution, CV preparation, per-job state
 * transitions, submit confirmation, cancellation and honest result mapping.
 */
export async function runApplications(
  ctx: CliContext,
  options: ApplicationRunOptions,
  deps: ApplicationRunDeps = {},
): Promise<ApplicationRunResult> {
  const emit = (event: ApplicationRunEvent) => {
    try {
      options.onEvent?.(event);
    } catch {
      // A UI/CLI listener must never break an application run.
    }
  };
  const info = (message: string) => emit({ type: "info", message });
  const resultsOut: Array<Record<string, unknown>> = [];
  let exitCode = 0;

  const recovered = ctx.store.recoverStaleProcessing();
  for (const item of recovered) {
    emit({ type: "recovered", ref: item.ref, outcome: item.outcome });
    info(
      `Recovered interrupted record ${item.ref} -> ${STATUS_LABELS[item.outcome === "pending" ? "pending" : "requires_action"]}`,
    );
  }

  const gateway = requireGateway(ctx);
  if (!ctx.config.llm.apiKey) {
    throw new ConfigError(
      "Form filling needs an LLM API key. Enter one in Settings → LLM API key or set JOB_AGENT_LLM_API_KEY.",
    );
  }

  const all = Boolean(options.all);
  const dryRun = options.dryRun ?? ctx.config.dryRun;
  const autoSubmit = options.autoSubmit ?? ctx.config.autoSubmit;
  const allowResubmit = Boolean(options.allowResubmit);
  const maxFlag = options.max;
  if (maxFlag !== undefined && maxFlag < 1) throw new ConfigError("Option --max must be >= 1.");
  if (all && (options.refs?.length ?? 0) > 0) throw new ConfigError("Use either job refs or --all, not both.");
  if (!all && (options.refs?.length ?? 0) === 0) {
    throw new ConfigError(
      "Usage: job-agent apply <jobRef...> [--dry-run] [--auto-submit] [--allow-resubmit] [--max N] | job-agent apply --all",
    );
  }

  const targets: Array<{ ref: string; record: ApplicationRecord }> = [];
  if (all) {
    const pending = ctx.store
      .listApplications()
      .filter((record) => record.status === "pending")
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    if (pending.length === 0) {
      info('No pending jobs in the queue. Select some first with "job-agent select <listingId>".');
      emit({ type: "run_finished", exitCode: 0, results: [], cancelled: false });
      return { exitCode: 0, results: [] };
    }
    for (const record of pending) targets.push({ ref: record.id, record });
  } else {
    for (const inputRef of options.refs ?? []) {
      let record = ctx.store.getApplication(inputRef);
      if (!record) {
        const job = await gateway.getJob(inputRef);
        if (!job) {
          throw new NotFoundError(
            `Job listing not found: ${inputRef}. Use "job-agent jobs list" to find a listing ID.`,
          );
        }
        if (job.lifecycleStatus !== "ACTIVE") {
          throw new ConfigError(`Listing ${inputRef} is ${job.lifecycleStatus}; only ACTIVE listings can be applied.`);
        }
        const adapter = adapterForJob(job);
        const selected = ctx.store.selectJobs([{ job, platform: adapter.id, applyUrl: initialNavigateUrl(job) }]);
        if (selected.duplicates.length > 0) {
          const duplicate = selected.duplicates[0]!;
          const summary = `Skipped ${inputRef}: ${duplicate.reason} (existing ${duplicate.existingRef}).`;
          info(summary);
          emit({ type: "job_skipped", ref: inputRef, reason: duplicate.reason, summary });
          continue;
        }
        record = selected.selected[0]!;
      }
      targets.push({ ref: record.id, record });
    }
  }
  if (targets.length === 0) {
    emit({ type: "run_finished", exitCode: 0, results: [], cancelled: Boolean(options.signal?.aborted) });
    return { exitCode: 0, results: [] };
  }
  const capped = maxFlag !== undefined ? targets.slice(0, maxFlag) : targets;

  const profile = await gateway.getCandidateProfile();
  const localProfile = loadLocalProfile(localProfilePath(ctx.config.homeDir));
  const answersText = formatAnswersText(
    mergeAnswers(profile, loadAnswers(ctx.config.answersPath), localProfileAnswerOverrides(localProfile)),
    ctx.secrets.valuesForRedaction(),
  );
  const cv = await prepareCvAttachment({
    profile,
    cvDir: ctx.config.cvDir,
    cvObjectsDir: ctx.config.syncObjectsDir,
    overridePath: options.cvPath,
    documentId: options.documentId,
  });
  const llm = deps.createLlm?.(ctx.config) ?? createLlmClientFromConfig(ctx.config.llm);
  const applyFn = deps.applyJobFn ?? applyJob;

  const traceLog = (ref: string | null, logFile: string) => (line: string) => {
    const safeLine = ctx.redactor(line);
    if (options.emitLogs) emit({ type: "log", ref, line: safeLine });
    if (options.traceToFile) {
      appendRedactedLog(
        path.join(ctx.config.logsDir, logFile),
        `[${new Date().toISOString()}] ${safeLine}`,
        ctx.redactor,
      );
    }
  };

  let browser: BrowserSession | null = null;
  try {
    browser = await (deps.openBrowser ?? BrowserSession.open)({
      engine: ctx.config.browser.engine,
      profileDir: ctx.config.browser.profileDir,
      executablePath: ctx.config.browser.executablePath,
    });
    for (const [index, target] of capped.entries()) {
      if (options.signal?.aborted) {
        exitCode = 130;
        break;
      }
      const record = ctx.store.getApplication(target.ref) ?? target.record;
      if (record.status === "processing") {
        info(`Skipping ${record.id}: currently Processing.`);
        emit({
          type: "job_finished",
          ref: record.id,
          status: record.status,
          reason: "already_processing",
          summary: "Currently Processing.",
          skipped: true,
        });
        continue;
      }
      if (record.status === "applied" && !allowResubmit) {
        info(`Skipping ${record.id}: already Applied.`);
        resultsOut.push({ ref: record.id, status: "applied", skipped: true, reason: "already_applied" });
        emit({
          type: "job_finished",
          ref: record.id,
          status: "applied",
          reason: "already_applied",
          summary: "Already Applied.",
          skipped: true,
        });
        continue;
      }
      if (record.submitAttemptedAt && !allowResubmit) {
        const message = `Skipping ${record.id}: a submit click was already recorded at ${record.submitAttemptedAt}. Check the website first; pass --allow-resubmit only after verifying nothing was sent.`;
        info(message);
        resultsOut.push({ ref: record.id, status: record.status, skipped: true, reason: "submit_already_attempted" });
        emit({
          type: "job_finished",
          ref: record.id,
          status: record.status,
          reason: "submit_already_attempted",
          summary: message,
          skipped: true,
        });
        continue;
      }

      let job: JobPosting | null = record.job.listingId ? await gateway.getJob(record.job.listingId) : null;
      if (job && job.lifecycleStatus !== "ACTIVE") {
        const message = `Listing ${job.id} is no longer ACTIVE (${job.lifecycleStatus}); not applying.`;
        ctx.store.setStatus(
          record.id,
          "failed",
          { reason: "listing_inactive", error: message, confirmation: null },
          { reason: "listing_inactive", note: message },
        );
        info(message);
        resultsOut.push({ ref: record.id, status: "failed", reason: "listing_inactive", summary: message });
        emit({
          type: "job_finished",
          ref: record.id,
          status: "failed",
          reason: "listing_inactive",
          summary: message,
        });
        continue;
      }
      if (!job) job = snapshotToJob(record);
      const adapter = adapterForJob(job);
      const dup = ctx.store.checkDuplicate(
        { listingId: job.listingId, jobId: job.jobId, url: job.url },
        { allowResubmit },
      );
      if (dup.duplicate) {
        if (dup.existingRef === record.id) {
          const message = `Skipping ${record.id}: ${dup.reason}. Pass --allow-resubmit only after verifying on the website that nothing was sent.`;
          info(message);
          resultsOut.push({ ref: record.id, status: record.status, skipped: true, reason: dup.reason });
          emit({
            type: "job_finished",
            ref: record.id,
            status: record.status,
            reason: dup.reason,
            summary: message,
            skipped: true,
          });
          continue;
        }
        const message = `Duplicate of existing application ${dup.existingRef} (${dup.reason}).`;
        ctx.store.setStatus(
          record.id,
          "skipped",
          { reason: "duplicate", error: message },
          { reason: "duplicate", note: message },
        );
        info(`Skipped ${record.id}: ${message}`);
        resultsOut.push({ ref: record.id, status: "skipped", reason: "duplicate", summary: message });
        emit({
          type: "job_finished",
          ref: record.id,
          status: "skipped",
          reason: "duplicate",
          summary: message,
        });
        continue;
      }

      const rate = ctx.store.checkRateLimit({
        maxPerHour: ctx.config.maxApplicationsPerHour,
        maxPerDay: ctx.config.maxApplicationsPerDay,
      });
      if (!rate.allowed) {
        const message = `Rate limit reached (${rate.reason}: ${rate.usedLastHour}/${ctx.config.maxApplicationsPerHour} per hour, ${rate.usedLastDay}/${ctx.config.maxApplicationsPerDay} per day). Next allowed at ${rate.resetAt}. Remaining jobs stay pending.`;
        info(message);
        resultsOut.push({ ref: record.id, status: record.status, stopped: true, reason: rate.reason, summary: message });
        emit({
          type: "job_finished",
          ref: record.id,
          status: record.status,
          reason: rate.reason,
          summary: message,
          skipped: true,
        });
        exitCode = 2;
        break;
      }

      const platformLabel = adapter.id;
      ctx.store.setStatus(
        record.id,
        "processing",
        {
          platform: platformLabel,
          dryRun,
          reason: null,
          error: null,
          confirmation: null,
          cvUsed: {
            kind: cv.kind,
            sourcePath: cv.path,
            sha256: cv.sha256,
            label: cv.label,
            ...(cv.documentId ? { documentId: cv.documentId } : {}),
          },
        },
        { note: dryRun ? "starting dry run" : "starting application" },
      );
      info(
        `\n[${index + 1}/${capped.length}] ${job.title} @ ${job.company} (${adapter.id})${dryRun ? " [dry-run]" : ""}`,
      );
      emit({
        type: "job_started",
        index,
        total: capped.length,
        ref: record.id,
        title: job.title,
        company: job.company,
        platform: adapter.id,
        dryRun,
      });

      const toolbox = new BrowserToolbox({
        browser,
        allowedUploadPaths: [cv.path],
        screenshotDir: ctx.config.proofsDir,
        redactor: ctx.redactor,
        ...(options.traceToFile || options.emitLogs
          ? { trace: traceLog(record.id, `trace-${safeLogName(record.id)}.log`) }
          : {}),
      });

      let result: ApplyResult;
      try {
        result = await applyFn(
          { browser: toolbox, llm, model: ctx.config.llm.model },
          {
            job,
            adapter,
            profile,
            cv,
            answersText,
            maxSteps: ctx.config.maxFormSteps,
            dryRun,
            autoSubmit,
            confirmSubmit: async (report) => {
              emit({
                type: "confirm_request",
                ref: record.id,
                job: { title: job.title, company: job.company },
                report,
              });
              const approved = await options.confirmSubmit({ ref: record.id, job, report, cv });
              emit({ type: "confirm_resolved", ref: record.id, approved });
              return approved;
            },
            beforeSubmit: async () => {
              const decision = ctx.store.checkRateLimit({
                maxPerHour: ctx.config.maxApplicationsPerHour,
                maxPerDay: ctx.config.maxApplicationsPerDay,
              });
              if (!decision.allowed) {
                throw new RateLimitError(
                  `Rate limit reached (${decision.reason}); next allowed at ${decision.resetAt}. Remaining jobs stay pending.`,
                  Date.parse(decision.resetAt) - Date.now(),
                );
              }
              ctx.store.recordSubmitAttempt(record.id, job.source);
            },
            screenshotDir: ctx.config.proofsDir,
            trace: options.traceToFile || options.emitLogs ? traceLog(record.id, "engine.log") : undefined,
            signal: options.signal,
          },
        );
      } catch (error) {
        if (error instanceof CancelledError || options.signal?.aborted) {
          const fresh = ctx.store.getApplication(record.id);
          if (fresh?.submitAttemptedAt) {
            ctx.store.setStatus(
              record.id,
              "requires_action",
              {
                reason: "interrupted_after_submit",
                error: "Cancelled after a submit click; check the website before resubmitting.",
              },
              { reason: "interrupted_after_submit", note: "cancelled by user after submit attempt" },
            );
            info(`Cancelled. ${record.id} set to Requires Action (a submit click may have happened).`);
          } else {
            ctx.store.setStatus(
              record.id,
              "pending",
              { reason: null, error: null, confirmation: null },
              { reason: "cancelled", note: "cancelled by user before submit" },
            );
            info(`Cancelled. ${record.id} returned to Pending; nothing was sent.`);
          }
          resultsOut.push({ ref: record.id, status: "cancelled", summary: "Cancelled by user" });
          emit({
            type: "job_finished",
            ref: record.id,
            status: "cancelled",
            reason: "cancelled",
            summary: "Cancelled by user",
          });
          exitCode = 130;
          break;
        }
        if (error instanceof RateLimitError) {
          ctx.store.setStatus(
            record.id,
            "pending",
            { reason: null, error: null, confirmation: null },
            { reason: "rate_limit", note: error.message },
          );
          info(error.message);
          resultsOut.push({
            ref: record.id,
            status: "pending",
            stopped: true,
            reason: "rate_limit",
            summary: error.message,
          });
          emit({
            type: "job_finished",
            ref: record.id,
            status: "pending",
            reason: "rate_limit",
            summary: error.message,
          });
          exitCode = 2;
          break;
        }
        const message = (error as Error).message;
        ctx.store.setStatus(
          record.id,
          "failed",
          { reason: "error", error: message, confirmation: null },
          { reason: "error", note: message },
        );
        info(`Failed ${record.id}: ${message}`);
        resultsOut.push({ ref: record.id, status: "failed", reason: "error", summary: message });
        emit({
          type: "job_finished",
          ref: record.id,
          status: "failed",
          reason: "error",
          summary: message,
        });
        continue;
      }

      const patchBase = {
        platform: result.platform,
        steps: result.steps,
        dryRun,
        reason: result.reason,
        confirmation: result.confirmation ?? null,
      };
      let finalStatus: ApplicationStatus;
      if (result.status === "applied") {
        finalStatus = "applied";
        ctx.store.setStatus(
          record.id,
          "applied",
          { ...patchBase, error: null },
          { reason: result.reason, note: result.summary.slice(0, 1200) },
        );
      } else if (result.status === "failed") {
        finalStatus = "failed";
        ctx.store.setStatus(
          record.id,
          "failed",
          { ...patchBase, error: result.summary.slice(0, 2500) },
          { reason: result.reason, note: result.summary.slice(0, 1200) },
        );
      } else {
        finalStatus = "requires_action";
        ctx.store.setStatus(
          record.id,
          "requires_action",
          { ...patchBase, error: result.summary.slice(0, 2500) },
          { reason: result.reason, note: result.summary.slice(0, 1200) },
        );
      }
      info(`${STATUS_LABELS[finalStatus]}: ${result.reason} — ${result.summary.split("\n")[0]!.slice(0, 240)}`);
      if (result.confirmation?.screenshotPath) info(`Proof screenshot: ${result.confirmation.screenshotPath}`);
      resultsOut.push({
        ref: record.id,
        status: finalStatus,
        reason: result.reason,
        summary: result.summary,
        confirmation: result.confirmation ?? null,
        screenshotPath: result.screenshotPath ?? null,
        steps: result.steps,
        platform: result.platform,
      });
      emit({
        type: "job_finished",
        ref: record.id,
        status: finalStatus,
        reason: result.reason,
        summary: result.summary,
        confirmation: result.confirmation ?? null,
        screenshotPath: result.screenshotPath ?? null,
        steps: result.steps,
        platform: result.platform,
      });

      if (index < capped.length - 1 && ctx.config.delayBetweenJobsMs > 0 && !options.signal?.aborted) {
        await delay(ctx.config.delayBetweenJobsMs);
      }
    }
  } finally {
    await browser?.close().catch(() => undefined);
  }

  emit({
    type: "run_finished",
    exitCode,
    results: resultsOut,
    cancelled: Boolean(options.signal?.aborted),
  });
  return { exitCode, results: resultsOut };
}
