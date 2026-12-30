import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { ZodError } from "zod";
import { adapterById, adapterForJob, listAdapters, loginUrlFor, resolveApplyUrl } from "../adapters/registry";
import { BrowserSession, browserLabel, type BrowserOpenOptions } from "../browser/session";
import {
  resolveBrowserBinary,
  type BrowserBinaryResolution,
  type ResolveBrowserBinaryOptions,
} from "../browser/resolver";
import {
  detectLoginCookies,
  loadBrowserLoginStatus,
  markPlatformLoggedIn,
  platformCookieHosts,
  removePlatformLogin,
  type BrowserLoginRecord,
  type BrowserLoginStatusMap,
} from "../browser/login-status";
import { createCliContext, requireGateway, type CliContext } from "../commands/common";
import { isPackagedRuntime, packageRoot, type ConfigOverrides } from "../config";
import { runApplications, type ApplicationRunDeps, type ApplicationRunEvent } from "../engine/application-runner";
import { AgentError, CancelledError, ConfigError, MissingCvError, NotFoundError, RateLimitError } from "../errors";
import { deleteSyncCache } from "../integration/sync-store";
import { applyLocalProfile, loadLocalProfile, localProfilePath } from "../store/local-profile";
import {
  SITE_TOKEN_SECRET,
  buildConnectUrl,
  ensureFreshSync,
  exchangeCode,
  generateLoginPkce,
  getAccountStatus,
  revokeSiteToken,
  runSync,
  type AccountStatus,
} from "../integration/website-sync";
import { BROWSER_ENGINES, LLM_API_FORMATS, LLM_PROVIDERS, type BrowserEngine } from "../types";
import * as service from "./service";

const DEFAULT_PORT = 4310;
const PENDING_LOGIN_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_LOGINS = 5;
const ACCOUNT_CALLBACK_PATH = "/api/account/callback";
const STATIC_FILES: Record<string, string> = {
  "/": "index.html",
  "/app.js": "app.js",
  "/app.css": "app.css",
  "/icon.png": "icon.png",
  "/fonts/instrument-sans-latin-ext.woff2": "fonts/instrument-sans-latin-ext.woff2",
  "/fonts/instrument-sans-latin.woff2": "fonts/instrument-sans-latin.woff2",
  "/fonts/plus-jakarta-sans-vietnamese.woff2": "fonts/plus-jakarta-sans-vietnamese.woff2",
  "/fonts/plus-jakarta-sans-latin-ext.woff2": "fonts/plus-jakarta-sans-latin-ext.woff2",
  "/fonts/plus-jakarta-sans-latin.woff2": "fonts/plus-jakarta-sans-latin.woff2",
  "/fonts/red-hat-mono-latin-ext.woff2": "fonts/red-hat-mono-latin-ext.woff2",
  "/fonts/red-hat-mono-latin.woff2": "fonts/red-hat-mono-latin.woff2",
  "/fonts/material-symbols-outlined.woff2": "fonts/material-symbols-outlined.woff2",
};
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
};

type UiEvent = { type: "snapshot" | "run" | "browser" | "refresh"; data: unknown };
type EventListener = (event: UiEvent) => void;

export type UiServerOptions = {
  port?: number;
  host?: string;
  openBrowser?: boolean;
  externalOpener?: (url: string) => void | Promise<void>;
  configOverrides?: ConfigOverrides;
  contextFactory?: (overrides: ConfigOverrides) => CliContext;
  token?: string;
  webDir?: string;
  runnerDeps?: ApplicationRunDeps;
  launchBrowser?: (options: BrowserOpenOptions) => Promise<BrowserSession>;
  resolveBrowser?: (
    engine: BrowserEngine,
    options?: ResolveBrowserBinaryOptions,
  ) => BrowserBinaryResolution;
};

export type UiRunJobSummary = {
  ref: string;
  title?: string;
  company?: string;
  status: string;
  reason?: string;
  summary?: string;
  confirmation?: unknown;
  screenshotPath?: string | null;
  steps?: number;
  platform?: string;
  skipped?: boolean;
};

export type UiRunSnapshot = {
  id: string;
  status: "running" | "awaiting_confirmation" | "completed" | "cancelled" | "failed";
  startedAt: string;
  finishedAt?: string;
  options: Record<string, unknown>;
  total: number;
  completed: number;
  current: { ref: string; title: string; company: string; platform: string; index: number; total: number; dryRun: boolean } | null;
  pendingConfirm: {
    confirmId: string;
    ref: string;
    title: string;
    company: string;
    submitSelector: string;
    submitFrame: string[];
    summary: string;
    requestedAt: string;
    cv: {
      label: string;
      kind: string;
      sha256: string;
      url: string;
    } | null;
  } | null;
  jobs: UiRunJobSummary[];
  logs: Array<{ at: string; ref: string | null; line: string }>;
  error?: string;
  exitCode?: number;
  cancelling: boolean;
};

type RunRecord = Omit<UiRunSnapshot, "pendingConfirm"> & {
  pendingConfirm: UiRunSnapshot["pendingConfirm"];
  abort: AbortController;
};

type ManualBrowserInfo = {
  active: boolean;
  engine: BrowserEngine;
  mode: "login" | "job";
  platform: string | null;
  platformLabel: string;
  url: string;
  title: string;
  openedAt: string;
  loginDetected?: boolean;
  loggedInAt?: string;
};

type PendingLogin = {
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
};

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function statusForError(error: unknown): number {
  if (error instanceof ConfigError || error instanceof MissingCvError) return 400;
  if (error instanceof NotFoundError) return 404;
  if (error instanceof RateLimitError) return 429;
  if (error instanceof CancelledError) return 409;
  if (error instanceof ZodError) return 400;
  if (error instanceof AgentError) return 400;
  return 500;
}

function errorBody(error: unknown, redact: (text: string) => string) {
  const message = error instanceof ZodError
    ? error.issues.map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`).join("; ")
    : error instanceof Error
      ? error.message
      : String(error);
  return {
    code: error instanceof AgentError ? error.code : error instanceof ZodError ? "CONFIG_ERROR" : "INTERNAL_ERROR",
    message: redact(message),
  };
}

function readJsonBody(req: IncomingMessage, limitBytes = 12 * 1024 * 1024): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limitBytes) {
        fail(new ConfigError("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          fail(new ConfigError("Request body must be a JSON object."));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        fail(new ConfigError("Request body is not valid JSON."));
      }
    });
    req.on("error", (error) => fail(error));
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(body);
}

function sendText(res: ServerResponse, status: number, text: string, contentType = "text/plain; charset=utf-8"): void {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(text);
}

function sendPdfInline(res: ServerResponse, rootPath: string, filePath: string, label: string): void {
  const root = path.resolve(rootPath);
  let realRoot: string;
  let realTarget: string;
  try {
    realRoot = fs.realpathSync(root);
    realTarget = fs.realpathSync(path.resolve(filePath));
  } catch {
    throw new NotFoundError("File CV không còn tồn tại trên máy.");
  }
  if (!realTarget.startsWith(`${realRoot}${path.sep}`) || !fs.statSync(realTarget).isFile()) {
    throw new NotFoundError("File CV không hợp lệ.");
  }
  const content = fs.readFileSync(realTarget);
  const safeLabel = label || "cv.pdf";
  const asciiName = safeLabel.replace(/[^\x20-\x7E]/g, "_").replace(/["\\\r\n]/g, "_") || "cv.pdf";
  res.writeHead(200, {
    "Content-Type": "application/pdf",
    "Content-Length": String(content.length),
    "Content-Disposition": `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeLabel)}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(content);
}

const DENIED_HTML = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wenji Jobs</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f3ed;color:#1a1c1c;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:520px;padding:32px;background:#fff;border:1px solid #e4e4e7;border-radius:18px}code{background:#f1f1f0;padding:2px 6px;border-radius:6px}</style>
</head><body><main><h1>Phiên làm việc không hợp lệ</h1><p>Hãy mở giao diện bằng lệnh <code>job-agent ui</code> hoặc dùng lối tắt ứng dụng trên desktop. Mỗi lần khởi động tạo một mã truy cập ngẫu nhiên.</p></main></body></html>`;

class RunManager {
  private run: RunRecord | null = null;
  private confirmResolver: { confirmId: string; resolve: (approved: boolean) => void } | null = null;
  private donePromise: Promise<void> | null = null;
  private pendingCvPath: string | null = null;
  private pendingCvLabel = "cv.pdf";

  constructor(private readonly host: UiHost) {}

  isActive(): boolean {
    return Boolean(this.run && (this.run.status === "running" || this.run.status === "awaiting_confirmation"));
  }

  snapshot(): UiRunSnapshot | null {
    if (!this.run) return null;
    return this.toSnapshot(this.run);
  }

  private toSnapshot(run: RunRecord): UiRunSnapshot {
    return {
      id: run.id,
      status: run.status,
      startedAt: run.startedAt,
      ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
      options: { ...run.options },
      total: run.total,
      completed: run.completed,
      current: run.current ? { ...run.current } : null,
      pendingConfirm: run.pendingConfirm ? { ...run.pendingConfirm } : null,
      jobs: run.jobs.map((job) => ({ ...job })),
      logs: run.logs.map((log) => ({ ...log })),
      ...(run.error ? { error: run.error } : {}),
      ...(run.exitCode !== undefined ? { exitCode: run.exitCode } : {}),
      cancelling: run.cancelling,
    };
  }

  private clearPendingCv(): void {
    this.pendingCvPath = null;
    this.pendingCvLabel = "cv.pdf";
  }

  getPendingCvFile(): { path: string; label: string; kind: string; sha256: string } | null {
    const cv = this.run?.pendingConfirm?.cv;
    if (!cv || !this.pendingCvPath) return null;
    return { path: this.pendingCvPath, label: this.pendingCvLabel, kind: cv.kind, sha256: cv.sha256 };
  }

  private publish(): void {
    const snap = this.snapshot();
    if (snap) this.host.emit("run", snap);
  }

  private pushLog(run: RunRecord, line: string, ref: string | null = null): void {
    const safe = this.host.context().redactor(line);
    run.logs.push({ at: new Date().toISOString(), ref, line: safe });
    if (run.logs.length > 300) run.logs.splice(0, run.logs.length - 300);
  }

  private parseOptions(ctx: CliContext, body: Record<string, unknown>): {
    all: boolean;
    refs: string[];
    dryRun: boolean;
    autoSubmit: boolean;
    allowResubmit: boolean;
    max?: number;
    cvPath?: string;
    documentId?: string;
    summary: Record<string, unknown>;
  } {
    const all = body.all === true;
    let refs: string[] = [];
    if (body.refs !== undefined) {
      if (!Array.isArray(body.refs) || body.refs.some((item) => typeof item !== "string" || !item.trim())) {
        throw new ConfigError("refs must be an array of job refs.");
      }
      refs = (body.refs as string[]).map((item) => item.trim()).filter(Boolean);
    }
    if (all && refs.length > 0) throw new ConfigError("Use either refs or all, not both.");
    if (!all && refs.length === 0) throw new ConfigError("Chọn ít nhất một công việc trong hàng đợi để ứng tuyển.");
    const dryRun = typeof body.dryRun === "boolean" ? body.dryRun : ctx.config.dryRun;
    const autoSubmit = typeof body.autoSubmit === "boolean" ? body.autoSubmit : ctx.config.autoSubmit;
    const allowResubmit = body.allowResubmit === true;
    let max: number | undefined;
    if (body.max !== undefined && body.max !== null && body.max !== "") {
      const parsed = Number(body.max);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        throw new ConfigError("max must be an integer between 1 and 100.");
      }
      max = parsed;
    }
    let documentId: string | undefined;
    if (typeof body.documentId === "string" && body.documentId.trim()) documentId = body.documentId.trim();
    let cvPath: string | undefined;
    let cvFile: string | undefined;
    if (typeof body.cvFile === "string" && body.cvFile.trim()) {
      cvFile = body.cvFile.trim();
      const resolved = service.resolveCvFileInDir(ctx.config.cvDir, cvFile);
      if (!resolved) throw new ConfigError(`CV file "${cvFile}" was not found in the tool's CV folder.`);
      cvPath = resolved;
    }
    if (documentId && cvFile) throw new ConfigError("Chọn một nguồn CV: documentId hoặc cvFile, không chọn cả hai.");
    return {
      all,
      refs,
      dryRun,
      autoSubmit,
      allowResubmit,
      ...(max !== undefined ? { max } : {}),
      ...(cvPath ? { cvPath } : {}),
      ...(documentId ? { documentId } : {}),
      summary: {
        all,
        refs: all ? [] : refs,
        dryRun,
        autoSubmit,
        allowResubmit,
        ...(max !== undefined ? { max } : {}),
        ...(documentId ? { documentId } : {}),
        ...(cvFile ? { cvFile } : {}),
      },
    };
  }

  async start(body: Record<string, unknown>): Promise<UiRunSnapshot> {
    if (this.isActive()) {
      throw new ConfigError("Một tiến trình ứng tuyển đang chạy. Hãy chờ hoặc bấm Hủy trước khi bắt đầu tiến trình mới.");
    }
    const ctx = this.host.context();
    requireGateway(ctx);
    const sync = await ensureFreshSync({ config: ctx.config, secrets: ctx.secrets });
    if (sync.warning) ctx.info("Cảnh báo đồng bộ: " + sync.warning);
    await requireGateway(ctx).getCandidateProfile();
    if (!ctx.config.llm.apiKey) {
      throw new ConfigError(
        "Chưa có LLM API key. Vào Cài đặt để nhập key (lưu mã hoá) hoặc đặt JOB_AGENT_LLM_API_KEY trước khi chạy tự động ứng tuyển.",
      );
    }
    const parsed = this.parseOptions(ctx, body);
    if (parsed.all) {
      const pending = ctx.store.listApplications().filter((record) => record.status === "pending");
      if (pending.length === 0) {
        throw new ConfigError('Không có việc nào ở trạng thái Pending. Hãy chọn việc trong tab "Việc làm" trước.');
      }
    }
    await this.host.closeManualBrowser();

    const totalTargets = parsed.all
      ? Math.min(
          ctx.store.listApplications().filter((record) => record.status === "pending").length,
          parsed.max ?? Number.POSITIVE_INFINITY,
        )
      : Math.min(parsed.refs.length, parsed.max ?? Number.POSITIVE_INFINITY);
    const abort = new AbortController();
    const run: RunRecord = {
      id: crypto.randomUUID(),
      status: "running",
      startedAt: new Date().toISOString(),
      options: parsed.summary,
      total: totalTargets,
      completed: 0,
      current: null,
      pendingConfirm: null,
      jobs: [],
      logs: [],
      cancelling: false,
      abort,
    };
    this.clearPendingCv();
    this.run = run;
    this.pushLog(
      run,
      `Bắt đầu tiến trình ${parsed.summary.dryRun ? "CHẠY THỬ" : "ỨNG TUYỂN"}${parsed.summary.autoSubmit ? " (tự động gửi)" : " (xác nhận trước khi gửi)"}.`,
    );
    this.publish();
    this.host.emit("refresh", { scope: "run-started" });

    const onEvent = (event: ApplicationRunEvent) => this.handleEvent(run, event);
    this.donePromise = (async () => {
      try {
        const result = await runApplications(
          this.host.context(),
          {
            all: parsed.all,
            refs: parsed.all ? undefined : parsed.refs,
            dryRun: parsed.dryRun,
            autoSubmit: parsed.autoSubmit,
            allowResubmit: parsed.allowResubmit,
            ...(parsed.max !== undefined ? { max: parsed.max } : {}),
            ...(parsed.cvPath ? { cvPath: parsed.cvPath } : {}),
            ...(parsed.documentId ? { documentId: parsed.documentId } : {}),
            signal: abort.signal,
            emitLogs: true,
            traceToFile: false,
            onEvent,
            confirmSubmit: async (request) => {
              if (abort.signal.aborted) return false;
              const confirmId = crypto.randomUUID();
              run.status = "awaiting_confirmation";
              this.pendingCvPath = request.cv.path;
              this.pendingCvLabel = request.cv.label || "cv.pdf";
              run.pendingConfirm = {
                confirmId,
                ref: request.ref,
                title: request.job.title,
                company: request.job.company,
                submitSelector: request.report.submitSelector ?? "",
                submitFrame: request.report.submitFrame ?? [],
                summary: request.report.summary ?? "",
                requestedAt: new Date().toISOString(),
                cv: {
                  label: request.cv.label || "cv.pdf",
                  kind: request.cv.kind,
                  sha256: request.cv.sha256,
                  url: "/api/apply/current/cv",
                },
              };
              this.publish();
              return await new Promise<boolean>((resolve) => {
                this.confirmResolver = { confirmId, resolve };
              });
            },
          },
          this.host.runnerDeps,
        );
        if (run.status === "running" || run.status === "awaiting_confirmation") {
          // run_finished normally sets this; keep a safe fallback if the runner returns without it.
          run.exitCode = result.exitCode;
          run.status = abort.signal.aborted || result.exitCode === 130 ? "cancelled" : "completed";
          run.finishedAt = new Date().toISOString();
          run.current = null;
          run.pendingConfirm = null;
          this.clearPendingCv();
          this.publish();
        }
      } catch (error) {
        run.status = "failed";
        run.error = this.host.context().redactor(error instanceof Error ? error.message : String(error));
        run.finishedAt = new Date().toISOString();
        run.current = null;
        run.pendingConfirm = null;
        this.clearPendingCv();
        this.pushLog(run, `Lỗi tiến trình: ${run.error}`);
        this.publish();
      } finally {
        if (this.confirmResolver) {
          this.confirmResolver.resolve(false);
          this.confirmResolver = null;
        }
        this.host.emit("refresh", { scope: "run-finished" });
      }
    })();

    return this.toSnapshot(run);
  }

  private handleEvent(run: RunRecord, event: ApplicationRunEvent): void {
    if (event.type === "info") {
      this.pushLog(run, event.message);
      this.publish();
      return;
    }
    if (event.type === "log") {
      this.pushLog(run, event.line, event.ref);
      this.publish();
      return;
    }
    if (event.type === "recovered") {
      this.pushLog(run, `Đã khôi phục ${event.ref} → ${event.outcome}`);
      this.publish();
      return;
    }
    if (event.type === "job_started") {
      run.total = event.total;
      run.current = {
        ref: event.ref,
        title: event.title,
        company: event.company,
        platform: event.platform,
        index: event.index,
        total: event.total,
        dryRun: event.dryRun,
      };
      this.publish();
      return;
    }
    if (event.type === "job_skipped") {
      this.pushLog(run, event.summary, event.ref);
      this.publish();
      return;
    }
    if (event.type === "confirm_request") {
      // confirmSubmit callback sets pendingConfirm/status while awaiting the promise.
      this.publish();
      return;
    }
    if (event.type === "confirm_resolved") {
      run.pendingConfirm = null;
      this.clearPendingCv();
      if (run.status === "awaiting_confirmation") run.status = "running";
      this.publish();
      return;
    }
    if (event.type === "job_finished") {
      const current = run.current && run.current.ref === event.ref ? run.current : null;
      const record = this.host.context().store.getApplication(event.ref);
      const existingIndex = run.jobs.findIndex((job) => job.ref === event.ref && job.status === "processing");
      const summary: UiRunJobSummary = {
        ref: event.ref,
        ...(current?.title || record?.job.title ? { title: current?.title ?? record?.job.title } : {}),
        ...(current?.company || record?.job.company ? { company: current?.company ?? record?.job.company } : {}),
        status: event.status,
        ...(event.reason ? { reason: event.reason } : {}),
        summary: event.summary,
        ...(event.confirmation ? { confirmation: event.confirmation } : {}),
        ...(event.screenshotPath ? { screenshotPath: event.screenshotPath } : {}),
        ...(event.steps !== undefined ? { steps: event.steps } : {}),
        ...(event.platform ? { platform: event.platform } : {}),
        ...(event.skipped ? { skipped: true } : {}),
      };
      if (existingIndex >= 0) run.jobs[existingIndex] = summary;
      else run.jobs.push(summary);
      run.completed += 1;
      run.current = null;
      run.pendingConfirm = null;
      this.clearPendingCv();
      this.publish();
      return;
    }
    if (event.type === "run_finished") {
      run.exitCode = event.exitCode;
      run.status = event.cancelled || event.exitCode === 130 ? "cancelled" : "completed";
      run.finishedAt = new Date().toISOString();
      run.current = null;
      run.pendingConfirm = null;
      this.clearPendingCv();
      run.cancelling = false;
      this.publish();
    }
  }

  resolveConfirm(runId: string, confirmId: string, approved: boolean): UiRunSnapshot {
    if (!this.run || this.run.id !== runId) throw new NotFoundError("Tiến trình không còn tồn tại.");
    if (!this.run.pendingConfirm || this.run.pendingConfirm.confirmId !== confirmId) {
      throw new ConfigError("Không còn yêu cầu xác nhận này (có thể đã được xử lý hoặc đã hủy).");
    }
    const resolver = this.confirmResolver;
    this.run.pendingConfirm = null;
    this.run.status = "running";
    this.confirmResolver = null;
    this.clearPendingCv();
    this.pushLog(this.run, approved ? "Người dùng đã xác nhận gửi đơn." : "Người dùng từ chối gửi đơn.");
    this.publish();
    resolver?.resolve(approved);
    return this.toSnapshot(this.run);
  }

  cancel(runId: string): UiRunSnapshot {
    if (!this.run || this.run.id !== runId) throw new NotFoundError("Tiến trình không còn tồn tại.");
    if (this.isActive()) {
      this.run.cancelling = true;
      this.pushLog(this.run, "Đang yêu cầu hủy tiến trình...");
      const resolver = this.confirmResolver;
      this.confirmResolver = null;
      this.run.pendingConfirm = null;
      this.clearPendingCv();
      if (this.run.status === "awaiting_confirmation") this.run.status = "running";
      this.run.abort.abort();
      resolver?.resolve(false);
      this.publish();
    }
    return this.toSnapshot(this.run);
  }

  async stop(): Promise<void> {
    if (this.run && this.isActive()) this.cancel(this.run.id);
    const done = this.donePromise;
    if (done) await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
}

export interface UiHost {
  context(): CliContext;
  emit(type: UiEvent["type"], data: unknown): void;
  closeManualBrowser(): Promise<BrowserLoginRecord | null>;
  runnerDeps?: ApplicationRunDeps;
}

export class UiApp implements UiHost {
  readonly token: string;
  readonly pendingLogins = new Map<string, PendingLogin>();
  private ctx: CliContext;
  private readonly overrides: ConfigOverrides;
  private readonly listeners = new Set<EventListener>();
  private readonly runManager: RunManager;
  private manualBrowser: BrowserSession | null = null;
  private manualInfo: ManualBrowserInfo | null = null;
  private manualLoginTimer: NodeJS.Timeout | null = null;
  private readonly webDir: string;
  private readonly contextFactory?: UiServerOptions["contextFactory"];
  private readonly externalOpener: (url: string) => void | Promise<void>;
  private readonly launchBrowser: (options: BrowserOpenOptions) => Promise<BrowserSession>;
  private readonly resolveBrowser: (
    engine: BrowserEngine,
    options?: ResolveBrowserBinaryOptions,
  ) => BrowserBinaryResolution;
  port = 0;
  runnerDeps?: ApplicationRunDeps;

  constructor(options: UiServerOptions = {}) {
    this.token = options.token ?? crypto.randomBytes(24).toString("hex");
    this.overrides = options.configOverrides ?? {};
    this.runnerDeps = options.runnerDeps;
    this.contextFactory = options.contextFactory;
    this.externalOpener = options.externalOpener ?? ((url) => openExternalUrl(url));
    this.launchBrowser = options.launchBrowser ?? ((launchOptions) => BrowserSession.open(launchOptions));
    this.resolveBrowser = options.resolveBrowser ?? resolveBrowserBinary;
    this.ctx = this.createContext();
    // Recover leftovers from a previous crash once at startup; never while a live run owns records.
    this.ctx.store.recoverStaleProcessing();
    this.webDir = options.webDir ?? path.join(packageRoot(), "web");
    this.runManager = new RunManager(this);
  }

  private createContext(): CliContext {
    return this.contextFactory
      ? this.contextFactory(this.overrides)
      : createCliContext({ ...this.overrides, json: false });
  }

  context(): CliContext {
    return this.ctx;
  }

  getManualBrowserInfo(): ManualBrowserInfo | null {
    return this.manualInfo ? { ...this.manualInfo } : null;
  }

  getRunSnapshot(): UiRunSnapshot | null {
    return this.runManager.snapshot();
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(type: UiEvent["type"], data: unknown): void {
    for (const listener of this.listeners) {
      try {
        listener({ type, data });
      } catch {
        // ignore a broken SSE client
      }
    }
  }

  private async reloadContext(): Promise<void> {
    const next = this.createContext();
    const previous = this.ctx;
    this.ctx = next;
    await previous.close().catch(() => undefined);
  }

  private async loadProfileOrNull() {
    try {
      const profile = await service.getCandidateProfile(this.ctx);
      const overrides = loadLocalProfile(localProfilePath(this.ctx.config.homeDir));
      return Object.keys(overrides).length > 0 ? applyLocalProfile(profile, overrides) : profile;
    } catch {
      return null;
    }
  }

  private stopManualLoginWatch(): void {
    if (this.manualLoginTimer) {
      clearInterval(this.manualLoginTimer);
      this.manualLoginTimer = null;
    }
  }

  private watchManualLogin(browser: BrowserSession): void {
    this.stopManualLoginWatch();
    const check = () => {
      void this.checkManualLoginSuccess().catch(() => undefined);
    };
    const attach = (page: { on: (event: "load", listener: () => void) => unknown }) => {
      try {
        page.on("load", check);
      } catch {
        // page already closed
      }
    };
    for (const page of browser.context.pages()) attach(page);
    browser.context.on("page", attach);
    this.manualLoginTimer = setInterval(check, 1500);
    this.manualLoginTimer.unref?.();
  }

  private async checkManualLoginSuccess(): Promise<BrowserLoginRecord | null> {
    const browser = this.manualBrowser;
    const info = this.manualInfo;
    if (!browser || !info || info.mode !== "login" || !info.platform) return null;
    const adapter = adapterById(info.platform);
    if (!adapter) return null;
    if (info.loginDetected && info.loggedInAt) {
      return loadBrowserLoginStatus(this.ctx.config.homeDir, info.engine)[adapter.id] ?? null;
    }
    let cookies: Array<{ name: string; domain: string; value: string }>;
    try {
      cookies = await browser.context.cookies();
    } catch {
      return null;
    }
    if (this.manualBrowser !== browser || this.manualInfo !== info) return null;
    const names = detectLoginCookies(adapter, cookies);
    if (names.length === 0) return null;
    const engine = info.engine;
    const record = markPlatformLoggedIn(this.ctx.config.homeDir, engine, adapter.id, adapter.label, names);
    this.manualInfo = { ...info, loginDetected: true, loggedInAt: record.loggedInAt };
    this.stopManualLoginWatch();
    this.emit("browser", this.getManualBrowserInfo());
    return record;
  }

  async closeManualBrowser(): Promise<BrowserLoginRecord | null> {
    const browser = this.manualBrowser;
    let login: BrowserLoginRecord | null = null;
    if (browser && this.manualInfo?.mode === "login") {
      login = await this.checkManualLoginSuccess().catch(() => null);
    }
    this.stopManualLoginWatch();
    this.manualBrowser = null;
    const hadInfo = Boolean(this.manualInfo);
    this.manualInfo = null;
    if (hadInfo) this.emit("browser", null);
    await browser?.close().catch(() => undefined);
    return login;
  }

  async logoutPlatform(platformId: string): Promise<{
    platform: string;
    platformLabel: string;
    cookiesCleared: number;
    browserLogins: BrowserLoginStatusMap;
    browser: ManualBrowserInfo | null;
  }> {
    if (this.runManager.isActive()) {
      throw new ConfigError(
        "Không thể đăng xuất nền tảng khi tiến trình ứng tuyển đang chạy. Hãy chờ hoặc bấm Hủy trước.",
      );
    }
    const adapter = adapterById(platformId);
    if (!adapter || adapter.id === "generic") {
      throw new ConfigError(
        `Không tìm thấy nền tảng "${platformId}". Nền tảng hợp lệ: ${listAdapters()
          .filter((item) => item.id !== "generic")
          .map((item) => item.id)
          .join(", ")}`,
      );
    }
    const hosts = platformCookieHosts(adapter);
    let cookiesCleared = 0;
    const manualBrowser = this.manualBrowser;
    const engine = manualBrowser?.engine ?? this.ctx.config.browser.engine;
    if (manualBrowser) {
      cookiesCleared = await manualBrowser.clearCookiesForHosts(hosts);
      const info = this.manualInfo;
      if (info?.platform === adapter.id) {
        const updated = { ...info };
        delete updated.loginDetected;
        delete updated.loggedInAt;
        this.manualInfo = updated;
        this.emit("browser", this.getManualBrowserInfo());
        if (info.mode === "login") {
          await manualBrowser.page
            .reload({ waitUntil: "domcontentloaded", timeout: 15_000 })
            .catch(() => undefined);
        }
      }
    } else {
      const browser = await this.launchBrowser({
        engine: this.ctx.config.browser.engine,
        profileDir: this.ctx.config.browser.profileDir,
        executablePath: this.ctx.config.browser.executablePath,
        headless: true,
      });
      try {
        cookiesCleared = await browser.clearCookiesForHosts(hosts);
      } finally {
        await browser.close().catch(() => undefined);
      }
    }
    removePlatformLogin(this.ctx.config.homeDir, engine, adapter.id);
    this.emit("refresh", { scope: "platform-logout" });
    return {
      platform: adapter.id,
      platformLabel: adapter.label,
      cookiesCleared,
      browserLogins: loadBrowserLoginStatus(this.ctx.config.homeDir, this.ctx.config.browser.engine),
      browser: this.getManualBrowserInfo(),
    };
  }

  private async openManualBrowser(
    mode: "login" | "job",
    platform: string | null,
    platformLabel: string,
    url: string,
  ): Promise<ManualBrowserInfo> {
    if (this.runManager.isActive()) {
      throw new ConfigError(
        `Không thể mở ${browserLabel(this.ctx.config.browser.engine)} thủ công khi tiến trình ứng tuyển đang chạy. Hãy chờ hoặc bấm Hủy trước.`,
      );
    }
    await this.closeManualBrowser();
    const browser = await this.launchBrowser({
      engine: this.ctx.config.browser.engine,
      profileDir: this.ctx.config.browser.profileDir,
      executablePath: this.ctx.config.browser.executablePath,
    });
    try {
      const page = await browser.goto(url);
      const info: ManualBrowserInfo = {
        active: true,
        engine: browser.engine,
        mode,
        platform,
        platformLabel,
        url: page.url,
        title: page.title || "",
        openedAt: new Date().toISOString(),
      };
      this.manualBrowser = browser;
      this.manualInfo = info;
      browser.context.on("close", () => {
        if (this.manualBrowser === browser) {
          this.stopManualLoginWatch();
          this.manualBrowser = null;
          this.manualInfo = null;
          this.emit("browser", null);
        }
      });
      if (mode === "login" && platform) {
        this.watchManualLogin(browser);
        await this.checkManualLoginSuccess().catch(() => null);
      }
      this.emit("browser", this.getManualBrowserInfo());
      return this.getManualBrowserInfo() ?? info;
    } catch (error) {
      this.stopManualLoginWatch();
      await browser.close().catch(() => undefined);
      throw error;
    }
  }

  async openManualLogin(platformId: string): Promise<ManualBrowserInfo> {
    const adapter = adapterById(platformId);
    if (!adapter || adapter.id === "generic") {
      throw new ConfigError(
        `Không tìm thấy nền tảng "${platformId}". Nền tảng hợp lệ: ${listAdapters()
          .filter((item) => item.id !== "generic")
          .map((item) => item.id)
          .join(", ")}`,
      );
    }
    const url = loginUrlFor(adapter);
    if (!url) throw new ConfigError(`Chưa có URL đăng nhập cho ${adapter.id}.`);
    return this.openManualBrowser("login", adapter.id, adapter.label, url);
  }

  async openManualJob(ref: string): Promise<ManualBrowserInfo> {
    let url: string | null = null;
    const record = this.ctx.store.getApplication(ref);
    if (record) {
      url = record.job.url;
    } else {
      const job = await this.ctx.gateway.getJob(ref);
      if (job) url = resolveApplyUrl(job, adapterForJob(job));
    }
    if (!url) {
      throw new NotFoundError(`Không tìm thấy việc "${ref}". Dùng listing ID hoặc job ref trong hàng đợi.`);
    }
    return this.openManualBrowser("job", null, "Công việc thủ công", url);
  }

  private async getOverviewAccount(ctx: CliContext): Promise<AccountStatus & { syncWarning?: string }> {
    let account: AccountStatus & { syncWarning?: string } = getAccountStatus({
      config: ctx.config,
      secrets: ctx.secrets,
    });
    if (account.hasToken && account.stale) {
      try {
        const sync = await ensureFreshSync({ config: ctx.config, secrets: ctx.secrets });
        account = {
          ...getAccountStatus({ config: ctx.config, secrets: ctx.secrets }),
          ...(sync.warning ? { syncWarning: sync.warning } : {}),
        };
      } catch (error) {
        account = { ...account, error: ctx.redactor(error instanceof Error ? error.message : String(error)) };
      }
    }
    return account;
  }

  private async handleOverview(): Promise<unknown> {
    const ctx = this.ctx;
    const queue = await service.uiQueue(ctx);
    let profile: Record<string, unknown> | null = null;
    let profileError: string | null = null;
    try {
      profile = await service.getProfileSummary(ctx);
    } catch (error) {
      profileError = ctx.redactor(error instanceof Error ? error.message : String(error));
    }
    const doctor = await service.getDoctor(ctx);
    return {
      app: {
        name: "Wenji Jobs",
        version: "1.3.0",
        homeDir: ctx.config.homeDir,
      },
      account: await this.getOverviewAccount(ctx),
      llm: {
        configured: Boolean(ctx.config.llm.apiKey),
        provider: ctx.config.llm.provider,
        apiFormat: ctx.config.llm.apiFormat,
        model: ctx.config.llm.model,
        matchModel: ctx.config.llm.matchModel,
        baseUrl: ctx.config.llm.baseUrl,
      },
      limits: {
        maxApplicationsPerHour: ctx.config.maxApplicationsPerHour,
        maxApplicationsPerDay: ctx.config.maxApplicationsPerDay,
        maxFormSteps: ctx.config.maxFormSteps,
        autoSubmit: ctx.config.autoSubmit,
        dryRun: ctx.config.dryRun,
      },
      rate: queue.rate,
      counts: queue.counts,
      profile,
      profileError,
      doctor,
      platforms: service.listPlatforms(ctx),
      cvFiles: service.listCvFiles(ctx.config.cvDir),
      run: this.runManager.snapshot(),
      browserEngine: ctx.config.browser.engine,
      browser: this.getManualBrowserInfo(),
      browserLogins: loadBrowserLoginStatus(ctx.config.homeDir, ctx.config.browser.engine),
    };
  }

  private browserSettingsInfo() {
    const config = this.ctx.config;
    const detected = Object.fromEntries(
      BROWSER_ENGINES.map((engine) => {
        const resolution = this.resolveBrowser(engine, { configuredPath: null });
        return [engine, { available: Boolean(resolution.path), path: resolution.path }];
      }),
    ) as Record<BrowserEngine, { available: boolean; path: string | null }>;
    const current = this.resolveBrowser(config.browser.engine, {
      configuredPath: config.browser.executablePath,
    });
    return {
      engine: config.browser.engine,
      configuredPath: config.browser.executablePath ?? "",
      resolvedPath: current.path,
      available: Boolean(current.path),
      profileDir: config.browser.profileDir,
      detected,
    };
  }

  private async getSettingsPayload(): Promise<unknown> {
    const profile = await this.loadProfileOrNull();
    return { ...(service.getSettings(this.ctx, profile) as object), browser: this.browserSettingsInfo() };
  }

  private validateBrowserPatch(patch: service.SettingsPatch): void {
    const current = this.ctx.config.browser;
    const nextEngine = patch.browserEngine ?? current.engine;
    const nextPath =
      patch.browserExecutablePath !== undefined
        ? patch.browserExecutablePath.trim() || null
        : current.executablePath;
    const changed = nextEngine !== current.engine || (nextPath ?? "") !== (current.executablePath ?? "");
    if (!changed) return;
    if (this.manualBrowser) {
      throw new ConfigError(
        "Không thể đổi trình duyệt khi cửa sổ trình duyệt thủ công đang mở. Hãy đóng trình duyệt trước.",
      );
    }
    if (nextEngine === "firefox") {
      const firefoxResolution = this.resolveBrowser("firefox");
      if (!firefoxResolution.path) {
        throw new ConfigError(
          isPackagedRuntime()
            ? "Trình duyệt Firefox đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs."
            : 'Playwright Firefox chưa được cài. Chạy "npx playwright install firefox" trong job-agent/.',
        );
      }
      return;
    }
    const resolution = this.resolveBrowser(nextEngine, { configuredPath: nextPath });
    if (resolution.invalidManualPath) {
      throw new ConfigError(
        `Đường dẫn thực thi ${browserLabel(nextEngine)} không hợp lệ hoặc không thể thực thi: ${resolution.invalidManualPath}`,
      );
    }
    if (!resolution.path) {
      throw new ConfigError(
        `Không tìm thấy ${browserLabel(nextEngine)} trên máy. Cài ${browserLabel(nextEngine)} hoặc nhập đường dẫn thực thi trong Cài đặt → Trình duyệt.`,
      );
    }
  }

  private async handleSettingsConfig(body: Record<string, unknown>): Promise<unknown> {
    if (this.runManager.isActive()) throw new ConfigError("Không thể đổi cấu hình khi tiến trình ứng tuyển đang chạy.");
    const patch: service.SettingsPatch = {};
    const optString = (bodyKey: string, patchKey: keyof service.SettingsPatch) => {
      const value = body[bodyKey];
      if (value === undefined) return;
      if (typeof value !== "string") throw new ConfigError(`${bodyKey} phải là chuỗi.`);
      (patch as Record<string, unknown>)[patchKey] = value;
    };
    const optEnum = <T extends string>(
      bodyKey: string,
      patchKey: keyof service.SettingsPatch,
      allowed: readonly T[],
      label: string,
    ) => {
      const value = body[bodyKey];
      if (value === undefined) return;
      if (typeof value !== "string" || !(allowed as readonly string[]).includes(value.trim().toLowerCase())) {
        throw new ConfigError(`${bodyKey} phải là một trong: ${allowed.join(", ")} (${label}).`);
      }
      (patch as Record<string, unknown>)[patchKey] = value.trim().toLowerCase() as T;
    };
    const optInt = (bodyKey: string, patchKey: keyof service.SettingsPatch, min: number, max: number) => {
      const value = body[bodyKey];
      if (value === undefined || value === "") return;
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new ConfigError(`${bodyKey} phải là số nguyên từ ${min} đến ${max}.`);
      }
      (patch as Record<string, unknown>)[patchKey] = parsed;
    };
    const optBool = (bodyKey: string, patchKey: keyof service.SettingsPatch) => {
      const value = body[bodyKey];
      if (value === undefined) return;
      if (typeof value !== "boolean") throw new ConfigError(`${bodyKey} phải là true/false.`);
      (patch as Record<string, unknown>)[patchKey] = value;
    };
    optString("siteUrl", "siteUrl");
    optInt("syncTtlMinutes", "syncTtlMinutes", 1, 1440);
    optEnum("llmProvider", "llmProvider", LLM_PROVIDERS, "provider");
    optEnum("llmApiFormat", "llmApiFormat", LLM_API_FORMATS, "API format");
    optString("llmBaseUrl", "llmBaseUrl");
    optString("llmModel", "llmModel");
    optString("llmMatchModel", "llmMatchModel");
    optInt("llmTimeoutMs", "llmTimeoutMs", 1000, 600_000);
    optInt("maxApplicationsPerHour", "maxApplicationsPerHour", 1, 1000);
    optInt("maxApplicationsPerDay", "maxApplicationsPerDay", 1, 1000);
    optInt("maxFormSteps", "maxFormSteps", 1, 500);
    optInt("delayBetweenJobsMs", "delayBetweenJobsMs", 0, 600_000);
    optBool("autoSubmit", "autoSubmit");
    optBool("dryRun", "dryRun");
    optEnum("browserEngine", "browserEngine", BROWSER_ENGINES, "browser");
    optString("browserExecutablePath", "browserExecutablePath");
    if (patch.browserEngine !== undefined || patch.browserExecutablePath !== undefined) {
      if (this.manualBrowser) {
        throw new ConfigError(
          "Không thể đổi trình duyệt khi cửa sổ trình duyệt thủ công đang mở. Hãy đóng trình duyệt trước.",
        );
      }
      this.validateBrowserPatch(patch);
    }
    service.updateSettingsConfig(this.ctx.config.homeDir, patch);
    await this.reloadContext();
    this.emit("refresh", { scope: "settings" });
    return { settings: await this.getSettingsPayload() };
  }

  private assertOriginAllowed(req: IncomingMessage): void {
    const origin = headerString(req.headers.origin);
    if (!origin) return;
    const allowed = new Set([
      `http://127.0.0.1:${this.port}`,
      `http://localhost:${this.port}`,
      `http://[::1]:${this.port}`,
    ]);
    if (!allowed.has(origin)) throw new ConfigError("Cross-origin request rejected.");
  }

  private isAuthorized(req: IncomingMessage, url: URL): boolean {
    const header = headerString(req.headers["x-job-agent-token"]);
    const query = url.searchParams.get("token");
    const cookie = parseCookies(headerString(req.headers.cookie)).ja_session;
    return [header, query, cookie].some((candidate) => Boolean(candidate && constantTimeEqual(candidate, this.token)));
  }

  private prunePendingLogins(now = Date.now()): void {
    for (const [state, pending] of this.pendingLogins) {
      if (now - pending.createdAt > PENDING_LOGIN_TTL_MS) this.pendingLogins.delete(state);
    }
  }

  private reservePendingLoginSlot(): void {
    while (this.pendingLogins.size >= MAX_PENDING_LOGINS) {
      let oldestState: string | null = null;
      let oldestCreatedAt = Number.POSITIVE_INFINITY;
      for (const [state, pending] of this.pendingLogins) {
        if (pending.createdAt < oldestCreatedAt) {
          oldestCreatedAt = pending.createdAt;
          oldestState = state;
        }
      }
      if (oldestState === null) break;
      this.pendingLogins.delete(oldestState);
    }
  }

  private sendRedirect(res: ServerResponse, location: string): void {
    res.writeHead(302, { Location: location, "Cache-Control": "no-store" });
    res.end();
  }

  private async handleAccountCallback(res: ServerResponse, url: URL): Promise<void> {
    const state = url.searchParams.get("state") ?? "";
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    this.prunePendingLogins();
    const pending = state ? this.pendingLogins.get(state) : undefined;
    if (!pending) {
      this.sendRedirect(
        res,
        `/?account=error&message=${encodeURIComponent("State đăng nhập không hợp lệ hoặc đã hết hạn.")}`,
      );
      return;
    }
    this.pendingLogins.delete(state);
    if (error) {
      if (error === "access_denied") {
        this.sendRedirect(res, "/?account=denied");
        return;
      }
      const detail = url.searchParams.get("error_description") || error;
      this.sendRedirect(res, `/?account=error&message=${encodeURIComponent(this.ctx.redactor(detail))}`);
      return;
    }
    if (!code) {
      this.sendRedirect(res, `/?account=error&message=${encodeURIComponent("Website không trả mã đăng nhập.")}`);
      return;
    }
    try {
      const exchanged = await exchangeCode({
        siteUrl: this.ctx.config.siteUrl,
        code,
        codeVerifier: pending.codeVerifier,
        clientName: "job-agent-ui",
      });
      this.ctx.secrets.set(SITE_TOKEN_SECRET, exchanged.token);
      // Rebuild the redactor so the new site token is masked in later errors/logs.
      await this.reloadContext();
    } catch (error) {
      const message = this.ctx.redactor(error instanceof Error ? error.message : String(error));
      this.sendRedirect(res, `/?account=error&message=${encodeURIComponent(message)}`);
      return;
    }
    let syncFailed = false;
    try {
      await runSync({ config: this.ctx.config, secrets: this.ctx.secrets });
    } catch {
      syncFailed = true;
    }
    let location = `/?token=${encodeURIComponent(this.token)}&account=connected`;
    if (syncFailed) location += "&sync=failed";
    this.emit("refresh", { scope: "account" });
    this.sendRedirect(res, location);
  }

  async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = headerString(req.headers.host) ?? `127.0.0.1:${this.port}`;
    const url = new URL(req.url ?? "/", `http://${host}`);
    const method = req.method ?? "GET";
    try {
      if (method === "GET" && url.pathname === ACCOUNT_CALLBACK_PATH) {
        await this.handleAccountCallback(res, url);
        return;
      }
      if (method === "GET" || method === "HEAD") {
        const staticName = STATIC_FILES[url.pathname];
        if (staticName) {
          if (url.pathname === "/") {
            const queryToken = url.searchParams.get("token");
            const cookieToken = parseCookies(headerString(req.headers.cookie)).ja_session;
            const authorized =
              (queryToken && constantTimeEqual(queryToken, this.token)) ||
              (cookieToken && constantTimeEqual(cookieToken, this.token)) ||
              this.isAuthorized(req, url);
            if (!authorized) {
              sendText(res, 403, DENIED_HTML, "text/html; charset=utf-8");
              return;
            }
            const file = path.join(this.webDir, staticName);
            if (!fs.existsSync(file)) {
              sendText(res, 500, "UI files are missing. Run npm install in job-agent/.");
              return;
            }
            const html = fs.readFileSync(file, "utf8");
            const headers: Record<string, string> = {
              "Content-Type": MIME[".html"]!,
              "Content-Length": String(Buffer.byteLength(html)),
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
              "Referrer-Policy": "no-referrer",
              "Content-Security-Policy":
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
            };
            if (queryToken && constantTimeEqual(queryToken, this.token)) {
              headers["Set-Cookie"] = `ja_session=${this.token}; HttpOnly; SameSite=Strict; Path=/`;
            }
            res.writeHead(200, headers);
            res.end(method === "HEAD" ? undefined : html);
            return;
          }
          const file = path.join(this.webDir, staticName);
          if (!fs.existsSync(file)) {
            sendText(res, 404, "Not found");
            return;
          }
          const ext = path.extname(staticName);
          const content = fs.readFileSync(file);
          res.writeHead(200, {
            "Content-Type": MIME[ext] ?? "application/octet-stream",
            "Content-Length": content.length,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          });
          res.end(method === "HEAD" ? undefined : content);
          return;
        }
      }

      if (!url.pathname.startsWith("/api/")) {
        sendText(res, 404, "Not found");
        return;
      }
      if (!this.isAuthorized(req, url)) {
        sendJson(res, 401, { error: { code: "UNAUTHORIZED", message: "Phiên truy cập không hợp lệ. Mở lại giao diện từ lệnh job-agent ui." } });
        return;
      }
      if (method !== "GET" && method !== "HEAD") this.assertOriginAllowed(req);

      await this.handleApi(req, res, url, method);
    } catch (error) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // ignore
        }
        return;
      }
      sendJson(res, statusForError(error), { error: errorBody(error, this.ctx.redactor) });
    }
  }

  private async handleApi(req: IncomingMessage, res: ServerResponse, url: URL, method: string): Promise<void> {
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/api/events") {
      this.handleEvents(req, res, url);
      return;
    }
    if (method === "GET" && pathname === "/api/overview") {
      sendJson(res, 200, await this.handleOverview());
      return;
    }
    if (method === "GET" && pathname === "/api/jobs") {
      const limitRaw = url.searchParams.get("limit");
      let limit = 30;
      if (limitRaw !== null) {
        const parsed = Number(limitRaw);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
          throw new ConfigError("limit must be an integer between 1 and 200.");
        }
        limit = parsed;
      }
      const offsetRaw = url.searchParams.get("offset");
      let offset = 0;
      if (offsetRaw !== null) {
        const parsedOffset = Number(offsetRaw);
        if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
          throw new ConfigError("offset must be a non-negative integer.");
        }
        offset = parsedOffset;
      }
      const page = await service.uiListJobs(this.ctx, {
        query: url.searchParams.get("query") ?? undefined,
        source: url.searchParams.get("source") ?? undefined,
        location: url.searchParams.get("location") ?? undefined,
        limit,
        offset,
      });
      sendJson(res, 200, page);
      return;
    }
    if (method === "GET" && pathname.startsWith("/api/jobs/")) {
      const id = decodeURIComponent(pathname.slice("/api/jobs/".length));
      if (!id || id.includes("/")) throw new NotFoundError("Listing not found.");
      sendJson(res, 200, await service.uiGetJob(this.ctx, id));
      return;
    }
    if (method === "GET" && pathname === "/api/queue") {
      sendJson(res, 200, await service.uiQueue(this.ctx));
      return;
    }
    if (method === "GET" && pathname === "/api/apply/current") {
      sendJson(res, 200, { run: this.runManager.snapshot() });
      return;
    }
    if (method === "GET" && pathname === "/api/apply/current/cv") {
      const pendingCv = this.runManager.getPendingCvFile();
      if (!pendingCv) throw new NotFoundError("Chưa có CV nào đang chờ bạn xác nhận gửi.");
      sendPdfInline(res, this.ctx.config.cvDir, pendingCv.path, pendingCv.label);
      return;
    }
    if (method === "GET" && pathname === "/api/cv/preview") {
      const documentId = url.searchParams.get("doc")?.trim() || undefined;
      const fileName = url.searchParams.get("file")?.trim() || undefined;
      if (documentId && fileName) throw new ConfigError("Chỉ truyền một trong doc hoặc file để xem CV.");
      const profile = await this.loadProfileOrNull();
      const preview = await service.resolveCvPreview(this.ctx, profile, { documentId, fileName });
      sendPdfInline(res, this.ctx.config.cvDir, preview.path, preview.label);
      return;
    }
    if (method === "GET" && pathname === "/api/settings") {
      sendJson(res, 200, await this.getSettingsPayload());
      return;
    }
    if (method === "GET" && pathname === "/api/account") {
      sendJson(res, 200, getAccountStatus({ config: this.ctx.config, secrets: this.ctx.secrets }));
      return;
    }
    if (method === "GET" && pathname.startsWith("/api/proofs/")) {
      const ref = decodeURIComponent(pathname.slice("/api/proofs/".length));
      const record = this.ctx.store.getApplication(ref);
      const screenshotPath = record?.confirmation?.screenshotPath;
      if (!screenshotPath) throw new NotFoundError("Không có ảnh bằng chứng cho việc này.");
      const root = path.resolve(this.ctx.config.proofsDir);
      const target = path.resolve(screenshotPath);
      if (!target.startsWith(`${root}${path.sep}`)) throw new NotFoundError("Đường dẫn bằng chứng không hợp lệ.");
      let realTarget: string;
      let realRoot: string;
      try {
        realRoot = fs.realpathSync(root);
        realTarget = fs.realpathSync(target);
      } catch {
        throw new NotFoundError("Ảnh bằng chứng không còn tồn tại trên máy.");
      }
      if (!realTarget.startsWith(`${realRoot}${path.sep}`) || !fs.statSync(realTarget).isFile()) {
        throw new NotFoundError("Ảnh bằng chứng không hợp lệ.");
      }
      const ext = path.extname(realTarget).toLowerCase();
      const content = fs.readFileSync(realTarget);
      res.writeHead(200, {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Content-Length": content.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(content);
      return;
    }

    if (method !== "POST") {
      throw new NotFoundError("API endpoint not found.");
    }

    const body = await readJsonBody(req);

    if (pathname === "/api/recommend") {
      sendJson(res, 200, await service.uiRecommend(this.ctx, body));
      return;
    }
    if (pathname === "/api/queue/select") {
      if (!Array.isArray(body.jobIds) || body.jobIds.some((item) => typeof item !== "string")) {
        throw new ConfigError("jobIds must be an array of listing ids.");
      }
      const result = await service.uiSelectJobs(this.ctx, body.jobIds as string[]);
      this.emit("refresh", { scope: "queue" });
      sendJson(res, 200, result);
      return;
    }
    if (pathname === "/api/queue/skip") {
      if (!Array.isArray(body.refs) || body.refs.some((item) => typeof item !== "string")) {
        throw new ConfigError("refs must be an array of job refs.");
      }
      const reason = typeof body.reason === "string" ? body.reason : undefined;
      const outcomes = await service.uiSkipJobs(this.ctx, body.refs as string[], reason);
      this.emit("refresh", { scope: "queue" });
      sendJson(res, 200, { outcomes });
      return;
    }
    if (pathname === "/api/apply/start") {
      const run = await this.runManager.start(body);
      sendJson(res, 202, { run });
      return;
    }
    const confirmMatch = /^\/api\/apply\/([^/]+)\/confirm$/.exec(pathname);
    if (confirmMatch) {
      const runId = decodeURIComponent(confirmMatch[1]!);
      if (typeof body.confirmId !== "string" || typeof body.approved !== "boolean") {
        throw new ConfigError("confirmId and approved are required.");
      }
      const run = this.runManager.resolveConfirm(runId, body.confirmId, body.approved);
      sendJson(res, 200, { run });
      return;
    }
    const cancelMatch = /^\/api\/apply\/([^/]+)\/cancel$/.exec(pathname);
    if (cancelMatch) {
      const runId = decodeURIComponent(cancelMatch[1]!);
      const run = this.runManager.cancel(runId);
      sendJson(res, 200, { run });
      return;
    }
    if (pathname === "/api/browser/login") {
      if (typeof body.platform !== "string" || !body.platform.trim()) throw new ConfigError("platform is required.");
      const info = await this.openManualLogin(body.platform.trim());
      const login = info.platform ? (loadBrowserLoginStatus(this.ctx.config.homeDir, info.engine)[info.platform] ?? null) : null;
      sendJson(res, 200, { browser: info, login });
      return;
    }
    if (pathname === "/api/browser/open") {
      if (typeof body.ref !== "string" || !body.ref.trim()) throw new ConfigError("ref is required.");
      const info = await this.openManualJob(body.ref.trim());
      sendJson(res, 200, { browser: info });
      return;
    }
    if (pathname === "/api/browser/close") {
      const login = await this.closeManualBrowser();
      sendJson(res, 200, { browser: null, login });
      return;
    }
    if (pathname === "/api/browser/logout") {
      if (typeof body.platform !== "string" || !body.platform.trim()) throw new ConfigError("platform is required.");
      const result = await this.logoutPlatform(body.platform.trim());
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    if (pathname === "/api/settings/config") {
      sendJson(res, 200, await this.handleSettingsConfig(body));
      return;
    }
    if (pathname === "/api/profile/local") {
      sendJson(res, 200, service.saveLocalProfile(this.ctx, body));
      return;
    }
    if (pathname === "/api/profile/local/reset") {
      sendJson(res, 200, service.resetLocalProfile(this.ctx));
      return;
    }
    if (pathname === "/api/account/login/start") {
      this.prunePendingLogins();
      this.reservePendingLoginSlot();
      const pkce = generateLoginPkce();
      const redirectUri = `http://127.0.0.1:${this.port}${ACCOUNT_CALLBACK_PATH}`;
      this.pendingLogins.set(pkce.state, {
        codeVerifier: pkce.codeVerifier,
        redirectUri,
        createdAt: Date.now(),
      });
      const authorizeUrl = buildConnectUrl({
        siteUrl: this.ctx.config.siteUrl,
        redirectUri,
        state: pkce.state,
        codeChallenge: pkce.codeChallenge,
        clientName: "job-agent-ui",
      });
      void Promise.resolve(this.externalOpener(authorizeUrl)).catch(() => undefined);
      sendJson(res, 200, { authorizeUrl });
      return;
    }
    if (pathname === "/api/account/sync") {
      const summary = await runSync({ config: this.ctx.config, secrets: this.ctx.secrets });
      this.emit("refresh", { scope: "account" });
      sendJson(res, 200, summary);
      return;
    }
    if (pathname === "/api/account/logout") {
      let token: string | null = null;
      try {
        token = this.ctx.secrets.get(SITE_TOKEN_SECRET);
      } catch {
        token = null;
      }
      if (token) {
        try {
          await revokeSiteToken({ siteUrl: this.ctx.config.siteUrl, token });
        } catch {
          // Best effort; logout still clears local state.
        }
      }
      this.ctx.secrets.unset(SITE_TOKEN_SECRET);
      deleteSyncCache(this.ctx.config.syncDir);
      await this.reloadContext();
      deleteSyncCache(this.ctx.config.syncDir);
      this.emit("refresh", { scope: "account" });
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === "/api/settings/llm-key") {
      if (this.runManager.isActive()) throw new ConfigError("Không thể đổi LLM key khi tiến trình ứng tuyển đang chạy.");
      if (typeof body.apiKey !== "string") throw new ConfigError("apiKey must be a string.");
      const value = body.apiKey.trim();
      if (value) this.ctx.secrets.set("llm_api_key", value);
      else this.ctx.secrets.unset("llm_api_key");
      await this.reloadContext();
      this.emit("refresh", { scope: "settings" });
      sendJson(res, 200, { ok: true, hasKey: Boolean(this.ctx.config.llm.apiKey) });
      return;
    }
    if (pathname === "/api/answers") {
      const action = body.action;
      if (typeof body.key !== "string" || !body.key.trim()) throw new ConfigError("key is required.");
      const key = body.key.trim();
      if (action === "set") {
        if (typeof body.value !== "string") throw new ConfigError("value must be a string.");
        service.setSavedAnswer(this.ctx, key, body.value);
      } else if (action === "unset") {
        service.removeSavedAnswer(this.ctx, key);
      } else {
        throw new ConfigError('action must be "set" or "unset".');
      }
      sendJson(res, 200, { settings: await this.getSettingsPayload() });
      return;
    }
    if (pathname === "/api/secrets") {
      if (this.runManager.isActive()) throw new ConfigError("Không thể đổi secrets khi tiến trình ứng tuyển đang chạy.");
      const action = body.action;
      if (typeof body.name !== "string" || !body.name.trim()) throw new ConfigError("name is required.");
      const name = body.name.trim();
      if (action === "set") {
        if (typeof body.value !== "string" || !body.value) throw new ConfigError("value is required.");
        service.setStoredSecret(this.ctx, name, body.value);
      } else if (action === "unset") {
        service.unsetStoredSecret(this.ctx, name);
      } else {
        throw new ConfigError('action must be "set" or "unset".');
      }
      await this.reloadContext();
      sendJson(res, 200, { names: service.listSecretNames(this.ctx) });
      return;
    }
    if (pathname === "/api/cv/prepare") {
      const attachment = await service.prepareCvUpload(this.ctx, {
        documentId: typeof body.documentId === "string" ? body.documentId : undefined,
        fileName: typeof body.fileName === "string" ? body.fileName : undefined,
        dataBase64: typeof body.dataBase64 === "string" ? body.dataBase64 : undefined,
      });
      sendJson(res, 200, { attachment, files: service.listCvFiles(this.ctx.config.cvDir) });
      return;
    }

    throw new NotFoundError("API endpoint not found.");
  }

  private handleEvents(req: IncomingMessage, res: ServerResponse, url: URL): void {
    void url;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    });
    const writeEvent = (type: string, data: unknown) => {
      if (res.writableEnded) return;
      try {
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        // connection closed
      }
    };
    writeEvent("snapshot", {
      run: this.runManager.snapshot(),
      browser: this.getManualBrowserInfo(),
    });
    const unsubscribe = this.subscribe((event) => writeEvent(event.type, event.data));
    const timer = setInterval(() => {
      if (!res.writableEnded) {
        try {
          res.write(": keep-alive\n\n");
        } catch {
          // ignore
        }
      }
    }, 15_000);
    req.on("close", () => {
      clearInterval(timer);
      unsubscribe();
    });
  }

  async close(): Promise<void> {
    await this.runManager.stop();
    await this.closeManualBrowser();
    this.listeners.clear();
    await this.ctx.close().catch(() => undefined);
  }
}

function listen(server: http.Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function listenOnAvailablePort(server: http.Server, requested: number, host: string): Promise<number> {
  if (requested === 0) {
    await listen(server, 0, host);
    const address = server.address();
    return typeof address === "object" && address ? address.port : 0;
  }
  let lastError: unknown = null;
  for (let offset = 0; offset <= 20; offset += 1) {
    try {
      await listen(server, requested + offset, host);
      return requested + offset;
    } catch (error) {
      lastError = error;
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
  throw lastError ?? new Error("No free port found.");
}

export async function openExternalUrl(url: string): Promise<void> {
  const platform = process.platform;
  const command = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // Opening the browser is best-effort; the URL is printed by the CLI.
  }
}

export type StartedUiServer = {
  app: UiApp;
  server: http.Server;
  port: number;
  url: string;
  token: string;
  close: () => Promise<void>;
};

export async function startUiServer(options: UiServerOptions = {}): Promise<StartedUiServer> {
  const host = options.host ?? "127.0.0.1";
  const app = new UiApp(options);
  const server = http.createServer((req, res) => {
    void app.handleRequest(req, res).catch((error) => {
      if (!res.headersSent) {
        sendText(res, 500, app.context().redactor(error instanceof Error ? error.message : String(error)));
      } else {
        res.end();
      }
    });
  });
  const requestedPort = options.port ?? DEFAULT_PORT;
  const port = await listenOnAvailablePort(server, requestedPort, host);
  app.port = port;
  const url = `http://127.0.0.1:${port}/?token=${app.token}`;
  if (options.openBrowser) {
    void Promise.resolve((options.externalOpener ?? openExternalUrl)(url)).catch(() => undefined);
  }
  let closed = false;
  return {
    app,
    server,
    port,
    url,
    token: app.token,
    close: async () => {
      if (closed) return;
      closed = true;
      await app.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}
