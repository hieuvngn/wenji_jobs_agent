import crypto from "node:crypto";
import fs from "node:fs";
import { AgentError, NotFoundError } from "../errors";
import {
  APPLICATION_STATUSES,
  type ApplicationRecord,
  type ApplicationStatus,
  type JobPosting,
  type JobSnapshot,
  type MatchResult,
  type StateFile,
  type SubmissionLogEntry,
} from "../types";
import { atomicWriteFile } from "./secrets";

export const STATE_VERSION = 1 as const;
const SUBMISSION_LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type SelectionInput = {
  job: JobPosting;
  platform: string;
  applyUrl: string;
};

export type SelectionResult = {
  selected: ApplicationRecord[];
  duplicates: Array<{ ref: string; reason: string; existingRef: string }>;
};

export type DuplicateCheck =
  | { duplicate: false }
  | { duplicate: true; reason: string; existingRef: string; existingStatus: ApplicationStatus };

export type RateLimitDecision =
  | { allowed: true; usedLastHour: number; usedLastDay: number }
  | { allowed: false; reason: "hour_limit" | "day_limit"; resetAt: string; usedLastHour: number; usedLastDay: number };

export type StatusPatch = Omit<
  Partial<
    Pick<
      ApplicationRecord,
      | "platform"
      | "cvUsed"
      | "reason"
      | "error"
      | "confirmation"
      | "dryRun"
      | "steps"
      | "notes"
      | "startedAt"
      | "finishedAt"
      | "submitAttemptedAt"
      | "submitAttempts"
      | "job"
    >
  >,
  "reason" | "error" | "confirmation"
> & {
  reason?: string | null;
  error?: string | null;
  confirmation?: ApplicationRecord["confirmation"] | null;
};

export function normalizeJobUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    url.protocol = url.protocol.toLowerCase();
    url.hostname = url.hostname.toLowerCase();
    const dropParams = new Set(["fbclid", "gclid", "msclkid", "trk", "trackingid"]);
    for (const key of [...url.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || dropParams.has(lower)) url.searchParams.delete(key);
      if (url.hostname === "freehire.me" && lower === "src") url.searchParams.delete(key);
    }
    let pathname = url.pathname.replace(/\/+$/, "");
    if (!pathname) pathname = "/";
    const search = url.searchParams.toString();
    return `${url.protocol}//${url.host}${pathname}${search ? `?${search}` : ""}`;
  } catch {
    return raw.trim();
  }
}

export function jobRefFor(job: Pick<JobPosting, "listingId" | "url">): string {
  if (job.listingId) return job.listingId;
  const hash = crypto.createHash("sha1").update(normalizeJobUrl(job.url)).digest("hex");
  return `url:${hash}`;
}

export function snapshotFromJob(job: JobPosting, applyUrl: string): JobSnapshot {
  return {
    listingId: job.listingId,
    jobId: job.jobId,
    source: job.source,
    externalId: job.externalId,
    title: job.title,
    company: job.company,
    location: job.location,
    url: job.url,
    applyUrl: applyUrl || job.url,
    salary: job.salary ?? null,
    postedAt: job.postedAt,
    validThrough: job.validThrough,
  };
}

function emptyState(): StateFile {
  return { version: STATE_VERSION, jobs: {}, matches: {}, applications: {}, submissionLog: [] };
}

function isStatus(value: unknown): value is ApplicationStatus {
  return typeof value === "string" && (APPLICATION_STATUSES as string[]).includes(value);
}

export class StateStore {
  constructor(private readonly statePath: string) {}

  load(): StateFile {
    if (!fs.existsSync(this.statePath)) return emptyState();
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
    } catch (error) {
      throw new AgentError("STATE_CORRUPT", `Cannot parse state file ${this.statePath}: ${(error as Error).message}`);
    }
    if (!parsed || typeof parsed !== "object") {
      throw new AgentError("STATE_CORRUPT", `State file ${this.statePath} is not a JSON object.`);
    }
    const candidate = parsed as Partial<StateFile>;
    if (candidate.version !== STATE_VERSION) {
      throw new AgentError("STATE_CORRUPT", `Unsupported state version in ${this.statePath}.`);
    }
    const state: StateFile = {
      version: STATE_VERSION,
      jobs: candidate.jobs && typeof candidate.jobs === "object" ? candidate.jobs : {},
      matches: candidate.matches && typeof candidate.matches === "object" ? candidate.matches : {},
      applications: candidate.applications && typeof candidate.applications === "object" ? candidate.applications : {},
      submissionLog: Array.isArray(candidate.submissionLog)
        ? candidate.submissionLog.filter(
            (entry): entry is SubmissionLogEntry =>
              Boolean(entry) && typeof entry === "object" && typeof (entry as SubmissionLogEntry).at === "string",
          )
        : [],
    };
    for (const [key, record] of Object.entries(state.applications)) {
      if (!record || typeof record !== "object" || !isStatus(record.status)) {
        throw new AgentError("STATE_CORRUPT", `Application record ${key} in state is invalid.`);
      }
    }
    return state;
  }

  save(state: StateFile): void {
    const cutoff = Date.now() - SUBMISSION_LOG_RETENTION_MS;
    const pruned: StateFile = {
      ...state,
      version: STATE_VERSION,
      submissionLog: state.submissionLog.filter((entry) => {
        const parsed = Date.parse(entry.at);
        return Number.isNaN(parsed) || parsed >= cutoff;
      }),
    };
    atomicWriteFile(this.statePath, `${JSON.stringify(pruned, null, 2)}\n`, 0o600);
  }

  update<T>(mutator: (state: StateFile) => T): T {
    const state = this.load();
    const result = mutator(state);
    this.save(state);
    return result;
  }

  listApplications(): ApplicationRecord[] {
    return Object.values(this.load().applications).sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    );
  }

  getApplication(idOrListingId: string): ApplicationRecord | null {
    const state = this.load();
    const direct = state.applications[idOrListingId];
    if (direct) return direct;
    for (const record of Object.values(state.applications)) {
      if (record.job.listingId === idOrListingId || record.job.jobId === idOrListingId) return record;
    }
    return null;
  }

  private static pushHistory(
    record: ApplicationRecord,
    to: ApplicationStatus,
    at: string,
    extra: { reason?: string; note?: string } = {},
  ): void {
    record.history.push({
      at,
      from: record.status === to ? null : record.status,
      to,
      ...(extra.reason ? { reason: extra.reason } : {}),
      ...(extra.note ? { note: extra.note } : {}),
    });
  }

  setStatus(
    ref: string,
    status: ApplicationStatus,
    patch: StatusPatch = {},
    history: { reason?: string; note?: string } = {},
    now: Date = new Date(),
  ): ApplicationRecord {
    return this.update((state) => {
      const record = this.resolveRecord(state, ref);
      const at = now.toISOString();
      const from = record.status;
      record.status = status;
      record.updatedAt = at;
      if (status === "processing") {
        record.startedAt ??= at;
      }
      if (status !== "processing") {
        record.finishedAt = at;
      }
      if (status === "pending") {
        record.finishedAt = undefined;
        record.startedAt = undefined;
      }
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        if (value === null) {
          delete (record as unknown as Record<string, unknown>)[key];
        } else {
          (record as unknown as Record<string, unknown>)[key] = value;
        }
      }
      if (from !== status || history.reason || history.note) {
        StateStore.pushHistory(record, status, at, history);
      }
      return structuredClone(record);
    });
  }

  private resolveRecord(state: StateFile, idOrListingId: string): ApplicationRecord {
    const direct = state.applications[idOrListingId];
    if (direct) return direct;
    for (const record of Object.values(state.applications)) {
      if (record.job.listingId === idOrListingId) return record;
    }
    throw new NotFoundError(`No application record found for "${idOrListingId}".`);
  }

  selectJobs(inputs: SelectionInput[], now: Date = new Date()): SelectionResult {
    return this.update((state) => {
      const result: SelectionResult = { selected: [], duplicates: [] };
      const at = now.toISOString();
      for (const input of inputs) {
        const ref = jobRefFor(input.job);
        const snapshot = snapshotFromJob(input.job, input.applyUrl);
        const existing = state.applications[ref];
        const otherDuplicate = this.findDuplicate(state, input.job, ref);
        if (existing) {
          const blockedReason = duplicateReasonFor(existing);
          if (blockedReason) {
            result.duplicates.push({ ref, reason: blockedReason, existingRef: ref });
            continue;
          }
          const from = existing.status;
          existing.job = snapshot;
          existing.platform = input.platform;
          existing.status = "pending";
          existing.reason = undefined;
          existing.error = undefined;
          existing.finishedAt = undefined;
          existing.startedAt = undefined;
          existing.updatedAt = at;
          if (from !== "pending") {
            StateStore.pushHistory(existing, "pending", at, { note: "selected for application" });
          }
          state.jobs[ref] = snapshot;
          result.selected.push(structuredClone(existing));
          continue;
        }
        if (otherDuplicate) {
          result.duplicates.push({ ref, reason: otherDuplicate.reason, existingRef: otherDuplicate.existingRef });
          continue;
        }
        const record: ApplicationRecord = {
          id: ref,
          job: snapshot,
          platform: input.platform,
          status: "pending",
          createdAt: at,
          updatedAt: at,
          submitAttempts: 0,
          history: [{ at, from: null, to: "pending", note: "selected for application" }],
        };
        state.applications[ref] = record;
        state.jobs[ref] = snapshot;
        result.selected.push(structuredClone(record));
      }
      return result;
    });
  }

  skipJobs(
    refs: string[],
    reason = "user_skipped",
    note?: string,
    now: Date = new Date(),
  ): Array<{ ref: string; changed: boolean; outcome: "skipped" | "not_found" | "protected" | "unchanged"; message?: string }> {
    return this.update((state) => {
      const at = now.toISOString();
      const outcomes: Array<{
        ref: string;
        changed: boolean;
        outcome: "skipped" | "not_found" | "protected" | "unchanged";
        message?: string;
      }> = [];
      for (const requested of refs) {
        let record = state.applications[requested];
        if (!record) {
          record = Object.values(state.applications).find((item) => item.job.listingId === requested);
        }
        if (!record) {
          outcomes.push({ ref: requested, changed: false, outcome: "not_found" });
          continue;
        }
        if (record.status === "skipped") {
          outcomes.push({ ref: record.id, changed: false, outcome: "unchanged" });
          continue;
        }
        if (record.status === "applied" || record.status === "processing" || record.submitAttemptedAt) {
          outcomes.push({
            ref: record.id,
            changed: false,
            outcome: "protected",
            message: "Cannot skip an application already submitted or in progress.",
          });
          continue;
        }
        record.status = "skipped";
        record.reason = reason;
        if (note) record.notes = note;
        record.finishedAt = at;
        record.updatedAt = at;
        StateStore.pushHistory(record, "skipped", at, { reason, note });
        outcomes.push({ ref: record.id, changed: true, outcome: "skipped" });
      }
      return outcomes;
    });
  }

  recordMatch(result: MatchResult): void {
    this.update((state) => {
      state.matches[result.jobRef] = result;
    });
  }

  recordMatches(results: MatchResult[]): void {
    if (results.length === 0) return;
    this.update((state) => {
      for (const result of results) state.matches[result.jobRef] = result;
    });
  }

  /** Check dedup against every stored application (same ref, jobId, or canonical URL). */
  checkDuplicate(job: Pick<JobPosting, "listingId" | "jobId" | "url">, opts: { allowResubmit?: boolean } = {}): DuplicateCheck {
    const state = this.load();
    const ref = jobRefFor(job);
    const found = this.findDuplicate(state, job, ref);
    if (!found) return { duplicate: false };
    if (opts.allowResubmit && (found.reason === "already_applied" || found.reason === "submit_already_attempted")) {
      return { duplicate: false };
    }
    const existing = state.applications[found.existingRef]!;
    return {
      duplicate: true,
      reason: found.reason,
      existingRef: found.existingRef,
      existingStatus: existing.status,
    };
  }

  private findDuplicate(
    state: StateFile,
    job: Pick<JobPosting, "listingId" | "jobId" | "url">,
    ref: string,
  ): { reason: string; existingRef: string } | null {
    const normalizedUrl = normalizeJobUrl(job.url);
    for (const record of Object.values(state.applications)) {
      const sameRef = record.id === ref || (job.listingId !== null && record.job.listingId === job.listingId);
      const sameJobId = Boolean(job.jobId) && record.job.jobId === job.jobId;
      const sameUrl = normalizeJobUrl(record.job.url) === normalizedUrl;
      if (!sameRef && !sameJobId && !sameUrl) continue;
      const reason = duplicateReasonFor(record);
      if (reason) return { reason, existingRef: record.id };
      if (sameJobId && record.status === "pending" && !sameRef) {
        return { reason: "already_in_queue", existingRef: record.id };
      }
    }
    return null;
  }

  /** Apply rate limits to an actual submit click, counted from submissionLog. */
  checkRateLimit(
    limits: { maxPerHour: number; maxPerDay: number },
    now: Date = new Date(),
  ): RateLimitDecision {
    const state = this.load();
    const nowMs = now.getTime();
    const hourStart = nowMs - 60 * 60 * 1000;
    const dayStart = nowMs - 24 * 60 * 60 * 1000;
    const lastHour = state.submissionLog.filter((entry) => {
      const t = Date.parse(entry.at);
      return !Number.isNaN(t) && t > hourStart && t <= nowMs;
    });
    const lastDay = state.submissionLog.filter((entry) => {
      const t = Date.parse(entry.at);
      return !Number.isNaN(t) && t > dayStart && t <= nowMs;
    });
    if (lastHour.length >= limits.maxPerHour) {
      const oldest = Math.min(...lastHour.map((entry) => Date.parse(entry.at)));
      return {
        allowed: false,
        reason: "hour_limit",
        resetAt: new Date(oldest + 60 * 60 * 1000).toISOString(),
        usedLastHour: lastHour.length,
        usedLastDay: lastDay.length,
      };
    }
    if (lastDay.length >= limits.maxPerDay) {
      const oldest = Math.min(...lastDay.map((entry) => Date.parse(entry.at)));
      return {
        allowed: false,
        reason: "day_limit",
        resetAt: new Date(oldest + 24 * 60 * 60 * 1000).toISOString(),
        usedLastHour: lastHour.length,
        usedLastDay: lastDay.length,
      };
    }
    return { allowed: true, usedLastHour: lastHour.length, usedLastDay: lastDay.length };
  }

  recordSubmitAttempt(ref: string, source: string, now: Date = new Date()): void {
    this.update((state) => {
      const record = this.resolveRecord(state, ref);
      const at = now.toISOString();
      record.submitAttemptedAt = at;
      record.submitAttempts = (record.submitAttempts ?? 0) + 1;
      record.updatedAt = at;
      state.submissionLog.push({ at, jobRef: record.id, source });
    });
  }

  /** Recover records left in Processing by a crashed/killed run. */
  recoverStaleProcessing(now: Date = new Date()): Array<{ ref: string; outcome: "pending" | "requires_action" }> {
    const state = this.load();
    const recovered: Array<{ ref: string; outcome: "pending" | "requires_action" }> = [];
    const at = now.toISOString();
    for (const record of Object.values(state.applications)) {
      if (record.status !== "processing") continue;
      if (record.submitAttemptedAt) {
        record.status = "requires_action";
        record.reason = "interrupted_after_submit";
        record.error = "The run stopped after clicking submit. Check the site before resubmitting.";
        record.finishedAt = at;
        record.updatedAt = at;
        StateStore.pushHistory(record, "requires_action", at, {
          reason: "interrupted_after_submit",
          note: "recovered stale processing record",
        });
        recovered.push({ ref: record.id, outcome: "requires_action" });
      } else {
        record.status = "pending";
        record.reason = "interrupted_before_submit";
        record.finishedAt = undefined;
        record.startedAt = undefined;
        record.updatedAt = at;
        StateStore.pushHistory(record, "pending", at, {
          reason: "interrupted_before_submit",
          note: "recovered stale processing record",
        });
        recovered.push({ ref: record.id, outcome: "pending" });
      }
    }
    if (recovered.length > 0) this.save(state);
    return recovered;
  }
}

function duplicateReasonFor(record: ApplicationRecord): string | null {
  if (record.status === "applied") return "already_applied";
  if (record.status === "processing") return "already_processing";
  if (record.submitAttemptedAt) return "submit_already_attempted";
  return null;
}
