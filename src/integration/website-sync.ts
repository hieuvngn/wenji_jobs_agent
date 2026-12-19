import crypto from "node:crypto";
import { z } from "zod";
import { ConfigError } from "../errors";
import type { SecretStore } from "../store/secrets";
import type {
  CandidateProfile,
  JobPosting,
  RuntimeConfig,
  SyncAccount,
  SyncSnapshot,
} from "../types";
import { readSnapshot, snapshotIsStale, writeSnapshot, writeSyncedObject } from "./sync-store";

export const SITE_TOKEN_SECRET = "site_sync_token";

const SESSION_EXPIRED_MESSAGE =
  "Phiên đăng nhập website đã hết hạn hoặc bị thu hồi. Hãy đăng nhập lại.";
const NOT_LOGGED_IN_MESSAGE =
  "Chưa đăng nhập website. Chạy `job-agent account login` hoặc đăng nhập trong giao diện.";
const MAX_SYNC_PAGES = 50;
const SYNC_PAGE_LIMIT = 200;
const JSON_TIMEOUT_MS = 15_000;
const PDF_TIMEOUT_MS = 30_000;
const REVOKE_TIMEOUT_MS = 10_000;
const REACHABILITY_TIMEOUT_MS = 5_000;

export type AccountStatus = {
  hasToken: boolean;
  account: SyncAccount | null;
  siteUrl: string;
  syncedAt: string | null;
  stale: boolean;
  jobCount: number;
  profileSummary: string | null;
  error: string | null;
};

export type SyncSummary = {
  syncedAt: string;
  account: SyncAccount;
  jobCount: number;
  warnings: string[];
};

const accountSchema = z
  .object({
    id: z.string().min(1),
    email: z.string().nullable(),
    name: z.string().nullable(),
  })
  .passthrough();

const tokenResponseSchema = z
  .object({
    token: z.string().min(1),
    tokenType: z.literal("Bearer"),
    expiresAt: z.string().min(1),
    account: accountSchema,
  })
  .passthrough();

const skillSchema = z
  .object({
    code: z.string(),
    label: z.string(),
  })
  .passthrough();

const resumeDocumentSchema = z
  .object({
    id: z.string(),
    templateId: z.string(),
    currentVersion: z.number(),
  })
  .passthrough();

const pdfExportSchema = z
  .object({
    documentId: z.string(),
    documentVersion: z.number(),
    templateId: z.string(),
    objectKey: z.string().min(1),
  })
  .passthrough();

const cvBaseSchema = z
  .object({
    originalObjectKey: z.string().nullable(),
  })
  .passthrough();

const profileSchema = z
  .object({
    ownerUserId: z.string(),
    skills: z.array(skillSchema),
    resumeDocuments: z.array(resumeDocumentSchema),
    pdfExports: z.array(pdfExportSchema),
    cvBase: cvBaseSchema.nullable().default(null),
  })
  .passthrough();

const jobSchema = z
  .object({
    id: z.string().min(1),
  })
  .passthrough();

const syncPageSchema = z
  .object({
    version: z.literal(1),
    syncedAt: z.string().min(1),
    account: accountSchema,
    profile: profileSchema.nullable(),
    jobs: z.array(jobSchema),
    nextCursor: z.string().nullable(),
  })
  .passthrough();

function parseWith<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const detail = issue ? `${issue.path.join(".") || "(root)"}: ${issue.message}` : "invalid";
    throw new ConfigError(`Website trả dữ liệu ${label} không hợp lệ (${detail}).`);
  }
  return result.data;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function siteBase(siteUrl: string): string {
  return siteUrl.replace(/\/+$/, "");
}

function isPdfBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

export function generateLoginPkce(): { state: string; codeVerifier: string; codeChallenge: string } {
  const state = crypto.randomBytes(24).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
  return { state, codeVerifier, codeChallenge };
}

export function buildConnectUrl(input: {
  siteUrl: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  clientName?: string;
}): string {
  const url = new URL(`${siteBase(input.siteUrl)}/job-agent/connect`);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (input.clientName) url.searchParams.set("client_name", input.clientName);
  return url.toString();
}

async function requestJson(url: string, init: RequestInit = {}, timeoutMs = JSON_TIMEOUT_MS): Promise<unknown> {
  const headers = new Headers(init.headers ?? {});
  if (!headers.has("accept")) headers.set("accept", "application/json");
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), headers });
  } catch (error) {
    throw new ConfigError(`Không kết nối được website: ${errorMessage(error)}`);
  }
  if (res.status === 401) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    throw new ConfigError(SESSION_EXPIRED_MESSAGE);
  }
  if (!res.ok) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    const suffix = res.statusText ? ` ${res.statusText}` : "";
    throw new ConfigError(`Website trả lỗi ${res.status}${suffix}.`);
  }
  try {
    return await res.json();
  } catch {
    throw new ConfigError("Website trả dữ liệu không phải JSON.");
  }
}

export async function exchangeCode(input: {
  siteUrl: string;
  code: string;
  codeVerifier: string;
  clientName?: string;
}): Promise<{ token: string; expiresAt: string; account: SyncAccount }> {
  const body: Record<string, string> = {
    code: input.code,
    code_verifier: input.codeVerifier,
  };
  if (input.clientName) body.client_name = input.clientName;
  const raw = await requestJson(`${siteBase(input.siteUrl)}/api/job-agent/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = parseWith(tokenResponseSchema, raw, "đổi mã đăng nhập");
  return { token: parsed.token, expiresAt: parsed.expiresAt, account: parsed.account };
}

type PdfFetchResult =
  | { kind: "ok"; bytes: Uint8Array }
  | { kind: "missing" }
  | { kind: "error"; message: string };

async function fetchPdf(url: string, token: string): Promise<PdfFetchResult> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { authorization: `Bearer ${token}`, accept: "application/pdf" },
      signal: AbortSignal.timeout(PDF_TIMEOUT_MS),
    });
  } catch (error) {
    return { kind: "error", message: `không kết nối được website (${errorMessage(error)})` };
  }
  if (res.status === 401) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    throw new ConfigError(SESSION_EXPIRED_MESSAGE);
  }
  if (res.status === 404) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    return { kind: "missing" };
  }
  if (!res.ok) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    const suffix = res.statusText ? ` ${res.statusText}` : "";
    return { kind: "error", message: `website trả lỗi ${res.status}${suffix}` };
  }
  let buffer: ArrayBuffer;
  try {
    buffer = await res.arrayBuffer();
  } catch (error) {
    return { kind: "error", message: `không đọc được dữ liệu PDF (${errorMessage(error)})` };
  }
  const bytes = new Uint8Array(buffer);
  if (!isPdfBytes(bytes)) {
    return { kind: "error", message: "website trả dữ liệu không phải PDF" };
  }
  return { kind: "ok", bytes };
}

export async function runSync(input: { config: RuntimeConfig; secrets: SecretStore }): Promise<SyncSummary> {
  const { config, secrets } = input;
  const token = secrets.get(SITE_TOKEN_SECRET);
  if (!token) throw new ConfigError(NOT_LOGGED_IN_MESSAGE);

  const base = siteBase(config.siteUrl);
  const authorization = `Bearer ${token}`;
  const jobs: JobPosting[] = [];
  const seenJobIds = new Set<string>();
  let account: SyncAccount | null = null;
  let profile: CandidateProfile | null = null;
  let syncedAt = "";
  let cursor: string | null = null;
  let pages = 0;

  do {
    if (pages >= MAX_SYNC_PAGES) {
      throw new ConfigError(`Website trả quá nhiều trang đồng bộ (giới hạn ${MAX_SYNC_PAGES} trang).`);
    }
    const query = `limit=${SYNC_PAGE_LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const raw = await requestJson(`${base}/api/job-agent/sync?${query}`, {
      method: "GET",
      headers: { authorization },
    });
    const page = parseWith(syncPageSchema, raw, "đồng bộ");
    if (pages === 0) {
      account = page.account;
      profile = page.profile as CandidateProfile | null;
      syncedAt = page.syncedAt;
    }
    for (const job of page.jobs as JobPosting[]) {
      if (seenJobIds.has(job.id)) continue;
      seenJobIds.add(job.id);
      jobs.push(job);
    }
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null);

  if (!account) throw new ConfigError("Website không trả thông tin tài khoản đồng bộ.");

  const warnings: string[] = [];
  const downloadObject = async (url: string, objectKey: string, label: string): Promise<void> => {
    const result = await fetchPdf(url, token);
    if (result.kind === "missing") return;
    if (result.kind === "error") {
      warnings.push(`Không tải được ${label}: ${result.message}.`);
      return;
    }
    try {
      writeSyncedObject(config.syncDir, account!.id, objectKey, result.bytes);
    } catch (error) {
      warnings.push(`Không ghi được ${label}: ${errorMessage(error)}.`);
    }
  };

  const baseCvKey = profile?.cvBase?.originalObjectKey ?? null;
  if (baseCvKey) {
    await downloadObject(`${base}/api/job-agent/cv/base`, baseCvKey, "CV gốc");
  }
  for (const document of profile?.resumeDocuments ?? []) {
    const exportRow = profile?.pdfExports.find(
      (row) =>
        row.documentId === document.id &&
        row.documentVersion === document.currentVersion &&
        row.templateId === document.templateId,
    );
    if (!exportRow) continue;
    await downloadObject(
      `${base}/api/job-agent/cv/resumes/${encodeURIComponent(document.id)}/export`,
      exportRow.objectKey,
      `PDF resume ${document.id}`,
    );
  }

  writeSnapshot(config.syncDir, {
    version: 1,
    siteUrl: config.siteUrl,
    syncedAt,
    account,
    profile,
    jobs,
  });

  return { syncedAt, account, jobCount: jobs.length, warnings };
}

export async function revokeSiteToken(input: { siteUrl: string; token: string }): Promise<boolean> {
  try {
    const res = await fetch(`${siteBase(input.siteUrl)}/api/job-agent/revoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${input.token}` },
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    return res.ok;
  } catch {
    return false;
  }
}

export async function checkSiteReachable(siteUrl: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(siteUrl, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "text/html,application/json;q=0.9,*/*;q=0.8" },
      signal: AbortSignal.timeout(REACHABILITY_TIMEOUT_MS),
    });
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    const suffix = res.statusText ? ` ${res.statusText}` : "";
    return { ok: res.ok, detail: `HTTP ${res.status}${suffix}` };
  } catch (error) {
    return { ok: false, detail: `Không kết nối được website: ${errorMessage(error)}` };
  }
}

function summarizeProfile(profile: CandidateProfile): string {
  const targetRole = profile.targetRole?.trim() || "(chưa đặt vị trí)";
  const skills = profile.skills.map((skill) => skill.label).filter(Boolean).join(", ") || "(chưa có kỹ năng)";
  const cvLine =
    (profile.cvText ?? profile.cvBase?.content ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "(chưa có CV)";
  const cvSummary = cvLine.length > 80 ? `${cvLine.slice(0, 77)}...` : cvLine;
  return `${targetRole} / ${skills} / ${cvSummary}`;
}

export function getAccountStatus(input: { config: RuntimeConfig; secrets: SecretStore }): AccountStatus {
  const { config, secrets } = input;
  let snapshot: SyncSnapshot | null = null;
  let error: string | null = null;
  try {
    snapshot = readSnapshot(config.syncDir);
  } catch (readError) {
    error = errorMessage(readError);
  }
  let token: string | null = null;
  try {
    token = secrets.get(SITE_TOKEN_SECRET);
  } catch (secretError) {
    error = error ?? errorMessage(secretError);
  }
  return {
    hasToken: Boolean(token),
    account: snapshot?.account ?? null,
    siteUrl: config.siteUrl,
    syncedAt: snapshot?.syncedAt ?? null,
    stale: snapshotIsStale(snapshot, config.syncTtlMinutes),
    jobCount: snapshot?.jobs.length ?? 0,
    profileSummary: snapshot?.profile ? summarizeProfile(snapshot.profile) : null,
    error,
  };
}

export async function ensureFreshSync(input: {
  config: RuntimeConfig;
  secrets: SecretStore;
}): Promise<{ synced: boolean; warning?: string }> {
  const { config, secrets } = input;
  let snapshot: SyncSnapshot | null = null;
  try {
    snapshot = readSnapshot(config.syncDir);
  } catch {
    snapshot = null;
  }
  if (snapshot && !snapshotIsStale(snapshot, config.syncTtlMinutes)) {
    return { synced: false };
  }
  let token: string | null;
  try {
    token = secrets.get(SITE_TOKEN_SECRET);
  } catch (error) {
    if (snapshot) {
      return {
        synced: false,
        warning: `Không đọc được token website: ${errorMessage(error)}. Đang dùng dữ liệu đồng bộ cũ.`,
      };
    }
    throw error;
  }
  if (!token) {
    if (snapshot) {
      return { synced: false, warning: "Chưa đăng nhập website; đang dùng dữ liệu đồng bộ cũ." };
    }
    return { synced: false };
  }
  try {
    await runSync({ config, secrets });
    return { synced: true };
  } catch (error) {
    if (snapshot) {
      return {
        synced: false,
        warning: `Không đồng bộ được website: ${errorMessage(error)} Đang dùng dữ liệu đồng bộ cũ.`,
      };
    }
    throw error;
  }
}
