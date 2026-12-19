import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PlatformAdapter } from "../adapters/types";
import { adapterForJob, initialNavigateUrl, listAdapters } from "../adapters/registry";
import type { CliContext } from "../commands/common";
import { ConfigError, MissingCvError, NotFoundError } from "../errors";
import {
  cvPrepareCommand,
  doctorCommand,
  jobsListCommand,
  jobsShowCommand,
  profileShowCommand,
} from "../commands/inspect";
import { recommendCommand } from "../commands/workflow";
import {
  LLM_API_FORMAT_PRESETS,
  LLM_PROVIDER_PRESETS,
  normalizeHttpUrl,
  readConfigFile,
  writeConfigFile,
  type ConfigFile,
} from "../config";
import { deriveProfileAnswers, loadAnswers, setAnswer, unsetAnswer } from "../integration/answers";
import { prepareCvAttachment } from "../integration/cv";
import { getAccountStatus } from "../integration/website-sync";
import {
  loadLocalProfile,
  localProfileAnswerOverrides,
  localProfilePath,
  resetLocalProfileFile,
  saveLocalProfileFile,
} from "../store/local-profile";
import { jobRefFor } from "../store/state-store";
import type {
  ApplicationRecord,
  ApplicationStatus,
  CandidateProfile,
  JobPosting,
  BrowserEngine,
  LlmApiFormat,
  LlmProvider,
  MatchResult,
} from "../types";
import { APPLICATION_STATUSES, STATUS_LABELS } from "../types";
import { requireGateway } from "../commands/common";

export const STATUS_ORDER: Record<ApplicationStatus, number> = {
  processing: 0,
  requires_action: 1,
  pending: 2,
  applied: 3,
  failed: 4,
  skipped: 5,
};

export type ShadowResult<T> = { data: T | null; info: string[]; code: number };

/** Run an existing CLI command with JSON output captured (same logic as the CLI). */
export async function runJsonCommand<T>(
  ctx: CliContext,
  invoke: (shadow: CliContext) => Promise<number>,
): Promise<ShadowResult<T>> {
  const out: string[] = [];
  const info: string[] = [];
  const shadow: CliContext = {
    ...ctx,
    json: true,
    out: (line) => out.push(line),
    info: (line) => info.push(line),
  };
  const code = await invoke(shadow);
  const text = out.join("\n").trim();
  let data: T | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = null;
    }
  }
  return { data, info, code };
}

export function adapterInfo(adapter: PlatformAdapter) {
  return {
    id: adapter.id,
    label: adapter.label,
    sources: adapter.sources,
    supportLevel: adapter.supportLevel,
    requiresLogin: adapter.requiresLogin,
    manualOnly: Boolean(adapter.manualOnly),
    verification: adapter.verification,
    hosts: adapter.hosts,
    notes: adapter.notes,
    loginUrl: adapter.loginUrl ?? (adapter.hosts[0] ? `https://${adapter.hosts[0]}/` : null),
  };
}

export function listPlatforms(ctx: CliContext) {
  void ctx;
  return listAdapters().map(adapterInfo);
}

export async function getDoctor(ctx: CliContext) {
  const result = await runJsonCommand<{ ok: boolean; checks: Array<{ name: string; status: string; detail: string }> }>(
    ctx,
    (shadow) => doctorCommand(shadow, { skipSiteProbe: true }),
  );
  return { ok: Boolean(result.data?.ok), checks: result.data?.checks ?? [], code: result.code };
}

export async function getProfileSummary(ctx: CliContext) {
  const result = await runJsonCommand<Record<string, unknown>>(ctx, (shadow) => profileShowCommand(shadow));
  if (result.data && !result.data.cvSummary) {
    const docs = Array.isArray(result.data.resumeDocuments) ? result.data.resumeDocuments : [];
    const cvBase = result.data.cvBase as { version?: number; kind?: string; language?: string; contentChars?: number } | null;
    const first = docs[0] as { title?: string; id?: string; currentVersion?: number; language?: string } | undefined;
    result.data.cvSummary = first
      ? `resume document "${first.title || first.id}" v${first.currentVersion ?? "?"} (${first.language ?? "?"})`
      : cvBase
        ? `CV base v${cvBase.version ?? "?"} (${cvBase.kind ?? "?"}, ${cvBase.language ?? "?"}; ${cvBase.contentChars ?? 0} chars)`
        : "none";
  }
  if (result.data) {
    const overrides = loadLocalProfile(localProfilePath(ctx.config.homeDir));
    for (const field of ["name", "email", "targetRole", "targetLocation", "desiredSalary"] as const) {
      if (overrides[field] !== undefined) result.data[field] = overrides[field];
    }
  }
  return result.data;
}

export function saveLocalProfile(ctx: CliContext, input: Record<string, unknown>) {
  const overrides = saveLocalProfileFile(localProfilePath(ctx.config.homeDir), input);
  return { ok: true, profileLocal: { overrides, count: Object.keys(overrides).length } };
}

export function resetLocalProfile(ctx: CliContext) {
  resetLocalProfileFile(localProfilePath(ctx.config.homeDir));
  return { ok: true, profileLocal: { overrides: {}, count: 0 } };
}

export async function getCandidateProfile(ctx: CliContext): Promise<CandidateProfile> {
  const gateway = requireGateway(ctx);
  return gateway.getCandidateProfile();
}

export type UiJobSummary = {
  id: string;
  listingId: string | null;
  jobId: string | null;
  source: string;
  title: string;
  company: string;
  location: string | null;
  url: string;
  salary: unknown;
  postedAt: string | null;
  validThrough: string | null;
  lifecycleStatus: string;
  adapter: ReturnType<typeof adapterInfo>;
  match: MatchResult | null;
  application: {
    id: string;
    status: ApplicationStatus;
    statusLabel: string;
    platform: string;
    updatedAt: string;
    reason?: string;
    submitAttemptedAt?: string;
  } | null;
  hasDescription: boolean;
};

function summarizeApplication(record: ApplicationRecord) {
  return {
    id: record.id,
    status: record.status,
    statusLabel: STATUS_LABELS[record.status],
    platform: record.platform,
    updatedAt: record.updatedAt,
    ...(record.reason ? { reason: record.reason } : {}),
    ...(record.submitAttemptedAt ? { submitAttemptedAt: record.submitAttemptedAt } : {}),
  };
}

export type UiJobQuery = {
  query?: string;
  source?: string;
  location?: string;
  limit?: number;
  offset?: number;
};

export async function uiListJobs(ctx: CliContext, params: UiJobQuery) {
  const limit = Math.min(200, Math.max(1, Math.trunc(params.limit ?? 30)));
  const offset = Math.max(0, Math.trunc(params.offset ?? 0));
  const flags: Record<string, string> = { limit: String(limit), offset: String(offset) };
  if (params.query?.trim()) flags.query = params.query.trim();
  if (params.source?.trim()) flags.source = params.source.trim();
  if (params.location?.trim()) flags.location = params.location.trim();
  const result = await runJsonCommand<{ jobs: JobPosting[]; total?: number }>(ctx, (shadow) => jobsListCommand(shadow, flags));
  const state = ctx.store.load();
  const matches = state.matches;
  const jobs = result.data?.jobs ?? [];
  const total = typeof result.data?.total === "number" ? result.data.total : jobs.length;
  const items = jobs.map((job): UiJobSummary => {
    const ref = jobRefFor(job);
    const record = state.applications[ref];
    const adapter = adapterForJob(job);
    return {
      id: job.id,
      listingId: job.listingId,
      jobId: job.jobId,
      source: job.source,
      title: job.title,
      company: job.company,
      location: job.location,
      url: job.url,
      salary: job.salary,
      postedAt: job.postedAt,
      validThrough: job.validThrough,
      lifecycleStatus: job.lifecycleStatus,
      adapter: adapterInfo(adapter),
      match: matches[ref] ?? null,
      application: record ? summarizeApplication(record) : null,
      hasDescription: Boolean(job.description || job.jdDescription || job.jdRequirements || job.jdBenefits),
    };
  });
  return {
    jobs: items,
    total,
    offset,
    limit,
    hasMore: offset + items.length < total,
  };
}

export async function uiGetJob(ctx: CliContext, id: string) {
  const result = await runJsonCommand<{ job: JobPosting; deterministic: unknown }>(ctx, (shadow) =>
    jobsShowCommand(shadow, [id]),
  );
  if (!result.data?.job) throw new NotFoundError(`Listing not found: ${id}`);
  const job = result.data.job;
  const state = ctx.store.load();
  const ref = jobRefFor(job);
  const record = state.applications[ref] ?? null;
  const adapter = adapterForJob(job);
  return {
    job,
    deterministic: result.data.deterministic ?? null,
    adapter: adapterInfo(adapter),
    match: state.matches[ref] ?? null,
    application: record,
    applicationRef: ref,
    initialUrl: initialNavigateUrl(job),
  };
}

export async function uiRecommend(ctx: CliContext, body: Record<string, unknown>) {
  const mode = typeof body.mode === "string" ? body.mode : "deterministic";
  if (!["auto", "deterministic", "ai"].includes(mode)) {
    throw new ConfigError('Recommendation mode must be "auto", "deterministic" or "ai".');
  }
  const flags: Record<string, string | boolean> = {};
  const numberOr = (key: string, min: number, max: number, fallback: number): string => {
    const raw = body[key];
    if (raw === undefined || raw === null || raw === "") return String(fallback);
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new ConfigError(`${key} must be an integer between ${min} and ${max}.`);
    }
    return String(value);
  };
  flags.limit = numberOr("limit", 1, 100, 15);
  flags["candidate-limit"] = numberOr("candidateLimit", 1, 200, 150);
  flags["ai-limit"] = numberOr("aiLimit", 0, 100, 10);
  const minScoreRaw = body.minScore === undefined || body.minScore === "" ? 0 : Number(body.minScore);
  if (!Number.isFinite(minScoreRaw) || minScoreRaw < 0 || minScoreRaw > 100) {
    throw new ConfigError("minScore must be a number between 0 and 100.");
  }
  flags["min-score"] = String(minScoreRaw);
  if (mode === "deterministic") flags["no-ai"] = true;
  if (mode === "ai") flags.ai = true;
  if (typeof body.query === "string" && body.query.trim()) flags.query = body.query.trim();
  if (typeof body.source === "string" && body.source.trim()) flags.source = body.source.trim();
  if (typeof body.location === "string" && body.location.trim()) flags.location = body.location.trim();
  const result = await runJsonCommand<{ method: string; warnings: string[]; results: MatchResult[] }>(ctx, (shadow) =>
    recommendCommand(shadow, flags),
  );
  if (!result.data) {
    return { method: mode, warnings: result.info, results: [] };
  }
  return {
    method: result.data.method,
    warnings: Array.from(new Set([...(result.data.warnings ?? []), ...result.info])),
    results: result.data.results ?? [],
  };
}

export async function uiSelectJobs(ctx: CliContext, refs: string[]) {
  if (refs.length === 0) throw new ConfigError("No job ids supplied.");
  const gateway = requireGateway(ctx);
  const inputs: Array<{ job: JobPosting; platform: string; applyUrl: string }> = [];
  const errors: Array<{ ref: string; error: string }> = [];
  for (const id of refs) {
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
  return {
    selected: result.selected.map((record) => ({
      ref: record.id,
      status: record.status,
      title: record.job.title,
      company: record.job.company,
    })),
    duplicates: result.duplicates,
    errors,
  };
}

export async function uiSkipJobs(ctx: CliContext, refs: string[], reason?: string) {
  if (refs.length === 0) throw new ConfigError("No job refs supplied.");
  const label = reason?.trim() || "user_skipped";
  let outcomes = ctx.store.skipJobs(refs, label);
  const notFound = outcomes.filter((item) => item.outcome === "not_found").map((item) => item.ref);
  if (notFound.length > 0) {
    for (const ref of notFound) {
      const job = await ctx.gateway.getJob(ref);
      if (!job) continue;
      const adapter = adapterForJob(job);
      ctx.store.selectJobs([{ job, platform: adapter.id, applyUrl: initialNavigateUrl(job) }]);
    }
    const retried = ctx.store.skipJobs(notFound, label);
    outcomes = [...outcomes.filter((item) => item.outcome !== "not_found"), ...retried];
  }
  return outcomes;
}

export async function uiQueue(ctx: CliContext) {
  const applications = [...ctx.store.listApplications()].sort(
    (left, right) => STATUS_ORDER[left.status] - STATUS_ORDER[right.status] || right.updatedAt.localeCompare(left.updatedAt),
  );
  const counts: Record<ApplicationStatus | "total", number> = {
    pending: 0,
    processing: 0,
    applied: 0,
    failed: 0,
    requires_action: 0,
    skipped: 0,
    total: applications.length,
  };
  for (const record of applications) counts[record.status] += 1;
  const rate = ctx.store.checkRateLimit({
    maxPerHour: ctx.config.maxApplicationsPerHour,
    maxPerDay: ctx.config.maxApplicationsPerDay,
  });
  return {
    applications,
    counts,
    rate: {
      allowed: rate.allowed,
      ...(rate.allowed
        ? { usedLastHour: rate.usedLastHour, usedLastDay: rate.usedLastDay }
        : { reason: rate.reason, resetAt: rate.resetAt, usedLastHour: rate.usedLastHour, usedLastDay: rate.usedLastDay }),
      maxPerHour: ctx.config.maxApplicationsPerHour,
      maxPerDay: ctx.config.maxApplicationsPerDay,
    },
    statusLabels: STATUS_LABELS,
  };
}

export function listCvFiles(cvDir: string) {
  let names: string[] = [];
  try {
    names = fs.readdirSync(cvDir);
  } catch {
    return [];
  }
  const files: Array<{ name: string; size: number; mtime: string }> = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".pdf")) continue;
    const target = path.join(cvDir, name);
    try {
      const stat = fs.lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      files.push({ name, size: stat.size, mtime: stat.mtime.toISOString() });
    } catch {
      // ignore files that disappeared
    }
  }
  return files.sort((left, right) => right.mtime.localeCompare(left.mtime));
}

export function resolveCvFileInDir(cvDir: string, name: string): string | null {
  if (!/^[A-Za-z0-9._-]+\.pdf$/i.test(name)) return null;
  if (name.includes("..") || path.basename(name) !== name) return null;
  const target = path.resolve(cvDir, name);
  const root = path.resolve(cvDir);
  if (!target.startsWith(`${root}${path.sep}`)) return null;
  try {
    const stat = fs.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    return target;
  } catch {
    return null;
  }
}

export function cvSummary(profile: CandidateProfile | null): string {
  if (!profile) return "none";
  if (profile.resumeDocuments.length > 0) {
    const doc = profile.resumeDocuments[0]!;
    return `resume document "${doc.title || doc.id}" v${doc.currentVersion} (${doc.language})${profile.pdfExports.length > 0 ? `; ${profile.pdfExports.length} PDF export(s)` : "; PDF will be rendered on demand"}`;
  }
  if (profile.cvBase) {
    return `CV base v${profile.cvBase.version} (${profile.cvBase.kind}, ${profile.cvBase.language}; ${profile.cvBase.content.length} chars)`;
  }
  return "none";
}

export function getSettings(ctx: CliContext, profile: CandidateProfile | null) {
  const fileConfig = readConfigFile(ctx.config.homeDir);
  const savedAnswers = loadAnswers(ctx.config.answersPath);
  const localProfile = loadLocalProfile(localProfilePath(ctx.config.homeDir));
  const derived = profile ? deriveProfileAnswers(profile, localProfileAnswerOverrides(localProfile)) : {};
  return {
    homeDir: ctx.config.homeDir,
    configPath: path.join(ctx.config.homeDir, "config.json"),
    profileLocal: { overrides: localProfile, count: Object.keys(localProfile).length },
    account: getAccountStatus({ config: ctx.config, secrets: ctx.secrets }),
    site: {
      siteUrl: ctx.config.siteUrl,
      fileSiteUrl: fileConfig.siteUrl ?? "",
      syncTtlMinutes: ctx.config.syncTtlMinutes,
    },
    llm: {
      provider: ctx.config.llm.provider,
      apiFormat: ctx.config.llm.apiFormat,
      baseUrl: ctx.config.llm.baseUrl,
      model: ctx.config.llm.model,
      matchModel: ctx.config.llm.matchModel,
      timeoutMs: ctx.config.llm.timeoutMs,
      hasKey: Boolean(ctx.config.llm.apiKey),
      providers: LLM_PROVIDER_PRESETS,
      apiFormats: LLM_API_FORMAT_PRESETS,
      fileProvider: fileConfig.llm?.provider ?? "",
      fileApiFormat: fileConfig.llm?.apiFormat ?? "",
      fileBaseUrl: fileConfig.llm?.baseUrl ?? "",
      fileModel: fileConfig.llm?.model ?? "",
      fileMatchModel: fileConfig.llm?.matchModel ?? "",
    },
    limits: {
      maxApplicationsPerHour: ctx.config.maxApplicationsPerHour,
      maxApplicationsPerDay: ctx.config.maxApplicationsPerDay,
      maxFormSteps: ctx.config.maxFormSteps,
      autoSubmit: ctx.config.autoSubmit,
      dryRun: ctx.config.dryRun,
      delayBetweenJobsMs: ctx.config.delayBetweenJobsMs,
    },
    answers: { saved: savedAnswers, derived },
    secrets: ctx.secrets.listNames(),
    cv: {
      summary: cvSummary(profile),
      documents: (profile?.resumeDocuments ?? []).map((doc) => ({
        id: doc.id,
        title: doc.title,
        language: doc.language,
        templateId: doc.templateId,
        currentVersion: doc.currentVersion,
        updatedAt: doc.updatedAt,
      })),
      pdfExports: profile?.pdfExports.length ?? 0,
      files: listCvFiles(ctx.config.cvDir),
    },
  };
}

export type SettingsPatch = {
  siteUrl?: string;
  syncTtlMinutes?: number;
  llmProvider?: LlmProvider;
  llmApiFormat?: LlmApiFormat;
  llmBaseUrl?: string;
  llmModel?: string;
  llmMatchModel?: string;
  llmTimeoutMs?: number;
  maxApplicationsPerHour?: number;
  maxApplicationsPerDay?: number;
  maxFormSteps?: number;
  autoSubmit?: boolean;
  dryRun?: boolean;
  delayBetweenJobsMs?: number;
  browserEngine?: BrowserEngine;
  browserExecutablePath?: string;
};

export function updateSettingsConfig(homeDir: string, patch: SettingsPatch): void {
  const current = readConfigFile(homeDir);
  const next: ConfigFile = { ...current, ...(current.llm ? { llm: { ...current.llm } } : {}) };

  if (patch.siteUrl !== undefined) {
    const trimmed = patch.siteUrl.trim();
    if (trimmed) next.siteUrl = normalizeHttpUrl(trimmed, "siteUrl");
    else delete next.siteUrl;
  }
  if (patch.syncTtlMinutes !== undefined) next.syncTtlMinutes = patch.syncTtlMinutes;

  const llmPatch: ConfigFile["llm"] = { ...(next.llm ?? {}) };
  let llmTouched = false;
  const assignLlmString = (key: "baseUrl" | "model" | "matchModel", value: string | undefined) => {
    if (value === undefined) return;
    llmTouched = true;
    const trimmed = value.trim();
    if (trimmed) llmPatch[key] = trimmed;
    else delete llmPatch[key];
  };
  if (patch.llmProvider !== undefined) {
    llmTouched = true;
    llmPatch.provider = patch.llmProvider;
  }
  if (patch.llmApiFormat !== undefined) {
    llmTouched = true;
    llmPatch.apiFormat = patch.llmApiFormat;
  }
  assignLlmString("baseUrl", patch.llmBaseUrl);
  if (patch.llmProvider !== undefined && patch.llmProvider !== "custom" && patch.llmBaseUrl === undefined) {
    delete llmPatch.baseUrl;
  }
  assignLlmString("model", patch.llmModel);
  assignLlmString("matchModel", patch.llmMatchModel);
  if (patch.llmTimeoutMs !== undefined) {
    llmTouched = true;
    llmPatch.timeoutMs = patch.llmTimeoutMs;
  }
  const effectiveProvider = llmPatch.provider ?? "openai";
  if (effectiveProvider === "custom") {
    if (!llmPatch.baseUrl?.trim()) {
      throw new ConfigError("Custom provider cần Base URL (dạng OpenAI Compatible hoặc Anthropic Compatible).");
    }
  } else {
    delete llmPatch.apiFormat;
  }
  if (llmTouched) {
    if (Object.keys(llmPatch).length > 0) next.llm = llmPatch;
    else delete next.llm;
  }

  if (patch.maxApplicationsPerHour !== undefined) next.maxApplicationsPerHour = patch.maxApplicationsPerHour;
  if (patch.maxApplicationsPerDay !== undefined) next.maxApplicationsPerDay = patch.maxApplicationsPerDay;
  if (patch.maxFormSteps !== undefined) next.maxFormSteps = patch.maxFormSteps;
  if (patch.autoSubmit !== undefined) next.autoSubmit = patch.autoSubmit;
  if (patch.dryRun !== undefined) next.dryRun = patch.dryRun;
  if (patch.delayBetweenJobsMs !== undefined) next.delayBetweenJobsMs = patch.delayBetweenJobsMs;

  if (patch.browserEngine !== undefined || patch.browserExecutablePath !== undefined) {
    const browser: NonNullable<ConfigFile["browser"]> = { ...(next.browser ?? {}) };
    if (patch.browserEngine !== undefined) browser.engine = patch.browserEngine;
    if (patch.browserExecutablePath !== undefined) {
      const trimmed = patch.browserExecutablePath.trim();
      if (trimmed) browser.executablePath = trimmed;
      else delete browser.executablePath;
    }
    if (Object.keys(browser).length > 0) next.browser = browser;
    else delete next.browser;
  }

  writeConfigFile(homeDir, next);
}

export async function prepareCvUpload(
  ctx: CliContext,
  input: { documentId?: string; fileName?: string; dataBase64?: string },
) {
  if (input.dataBase64 !== undefined) {
    if (typeof input.dataBase64 !== "string" || input.dataBase64.length === 0) {
      throw new ConfigError("Uploaded CV data is empty.");
    }
    const clean = input.dataBase64.replace(/^data:application\/pdf;base64,/i, "");
    const bytes = Buffer.from(clean, "base64");
    if (bytes.length === 0) throw new MissingCvError("Uploaded CV file is empty.");
    if (bytes.length > 10 * 1024 * 1024) throw new ConfigError("CV file is larger than 10 MB.");
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new ConfigError("Only PDF files are accepted for CV upload.");
    }
    const safeName = (input.fileName ?? "uploaded-cv.pdf").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 80) || "uploaded-cv.pdf";
    const finalName = safeName.toLowerCase().endsWith(".pdf") ? safeName : `${safeName}.pdf`;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-agent-cv-"));
    const uploadPath = path.join(tempDir, finalName);
    fs.writeFileSync(uploadPath, bytes, { mode: 0o600 });
    try {
      const result = await runJsonCommand<Record<string, unknown>>(ctx, (shadow) =>
        cvPrepareCommand(shadow, { file: uploadPath }),
      );
      return result.data;
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
  }
  const flags: Record<string, string> = {};
  if (input.documentId) flags.doc = input.documentId;
  const result = await runJsonCommand<Record<string, unknown>>(ctx, (shadow) => cvPrepareCommand(shadow, flags));
  return result.data;
}

export async function resolveCvPreview(
  ctx: CliContext,
  profile: CandidateProfile | null,
  input: { documentId?: string; fileName?: string },
): Promise<{ path: string; label: string; kind: string }> {
  if (input.fileName) {
    const resolved = resolveCvFileInDir(ctx.config.cvDir, input.fileName);
    if (!resolved) throw new NotFoundError("File CV không tồn tại trong thư mục tool.");
    const bytes = fs.readFileSync(resolved);
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new ConfigError("File CV không phải PDF hợp lệ.");
    }
    return { path: resolved, label: path.basename(resolved), kind: "cv_file" };
  }
  if (!profile) {
    throw new NotFoundError("Chưa có hồ sơ/CV đồng bộ từ website. Hãy đồng bộ tài khoản trước để xem CV.");
  }
  return prepareCvAttachment({
    profile,
    cvDir: ctx.config.cvDir,
    cvObjectsDir: ctx.config.syncObjectsDir,
    documentId: input.documentId,
  });
}

export function setSavedAnswer(ctx: CliContext, key: string, value: string) {
  return setAnswer(ctx.config.answersPath, key, value);
}

export function removeSavedAnswer(ctx: CliContext, key: string) {
  return unsetAnswer(ctx.config.answersPath, key);
}

export function listSecretNames(ctx: CliContext) {
  return ctx.secrets.listNames();
}

export function setStoredSecret(ctx: CliContext, name: string, value: string) {
  ctx.secrets.set(name, value);
}

export function unsetStoredSecret(ctx: CliContext, name: string) {
  return ctx.secrets.unset(name);
}

export { APPLICATION_STATUSES, STATUS_LABELS };
