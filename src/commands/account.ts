import crypto from "node:crypto";
import http from "node:http";
import { ConfigError } from "../errors";
import { deleteSyncCache } from "../integration/sync-store";
import {
  SITE_TOKEN_SECRET,
  buildConnectUrl,
  exchangeCode,
  generateLoginPkce,
  getAccountStatus,
  revokeSiteToken,
  runSync,
  type SyncSummary,
} from "../integration/website-sync";
import type { SyncAccount } from "../types";
import { openExternalUrl } from "../ui/server";
import { flagBool, jsonOutput, parseCommandArgs, type CliContext, type ParsedFlags } from "./common";

export type LoginCallbackServer = {
  redirectUri: string;
  waitForCode: () => Promise<string>;
  close: () => Promise<void>;
};

const CALLBACK_PATH = "/api/account/callback";

function sameState(expected: string, received: string): boolean {
  const expectedBytes = Buffer.from(expected, "utf8");
  const receivedBytes = Buffer.from(received, "utf8");
  return (
    expectedBytes.length === receivedBytes.length && crypto.timingSafeEqual(expectedBytes, receivedBytes)
  );
}

export async function openLoginCallbackServer(
  state: string,
  timeoutMs = 300_000,
): Promise<LoginCallbackServer> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let settled = false;
  let timer: NodeJS.Timeout | undefined;

  const settleResolve = (code: string): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve(code);
  };
  const settleReject = (error: ConfigError): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    reject(error);
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== CALLBACK_PATH) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
      res.end("Method not allowed");
      return;
    }
    const receivedState = url.searchParams.get("state") ?? "";
    if (!sameState(state, receivedState)) {
      // A stray request (other tab, prefetch, wrong flow) must not abort the pending login.
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("State đăng nhập không hợp lệ.");
      return;
    }
    const error = url.searchParams.get("error");
    if (error) {
      const detail = url.searchParams.get("error_description") || error;
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("Đăng nhập thất bại.");
      settleReject(
        new ConfigError(
          error === "access_denied" ? "Đã từ chối cấp quyền" : `Đăng nhập website thất bại: ${detail}`,
        ),
      );
      return;
    }
    const code = url.searchParams.get("code");
    if (!code) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("Thiếu mã đăng nhập.");
      settleReject(new ConfigError("Website không trả mã đăng nhập."));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      "<!doctype html><html><body><p>Đăng nhập thành công, có thể đóng tab này.</p></body></html>",
    );
    settleResolve(code);
  });

  const listen = Promise.withResolvers<void>();
  const onError = (error: Error) => listen.reject(error);
  server.once("error", onError);
  server.listen(0, "127.0.0.1", () => {
    server.off("error", onError);
    listen.resolve();
  });
  try {
    await listen.promise;
  } catch (error) {
    throw new ConfigError(
      `Không khởi động được máy chủ đăng nhập cục bộ: ${(error as Error).message}`,
    );
  }

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new ConfigError("Không khởi động được máy chủ đăng nhập cục bộ.");
  }

  timer = setTimeout(() => {
    settleReject(new ConfigError("Hết thời gian đăng nhập website."));
  }, timeoutMs);
  timer.unref?.();

  const redirectUri = `http://127.0.0.1:${address.port}${CALLBACK_PATH}`;
  const close = async (): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    if (!server.listening) return;
    const closed = Promise.withResolvers<void>();
    server.close(() => closed.resolve());
    server.closeAllConnections?.();
    await closed.promise;
  };
  return { redirectUri, waitForCode: () => promise, close };
}

function formatAccount(account: SyncAccount | null): string {
  if (!account) return "(chưa có)";
  if (account.name && account.email) return `${account.name} <${account.email}>`;
  return account.name ?? account.email ?? account.id;
}

function printSyncSummary(ctx: CliContext, summary: SyncSummary): void {
  if (ctx.json) {
    ctx.out(
      jsonOutput({
        account: summary.account,
        email: summary.account.email,
        jobs: summary.jobCount,
        syncedAt: summary.syncedAt,
        warnings: summary.warnings,
      }),
    );
    return;
  }
  ctx.out(`Tài khoản: ${formatAccount(summary.account)}`);
  ctx.out(`Email: ${summary.account.email ?? "-"}`);
  ctx.out(`Việc làm: ${summary.jobCount}`);
  ctx.out(`Đồng bộ lúc: ${summary.syncedAt}`);
  for (const warning of summary.warnings) ctx.info(`Cảnh báo: ${warning}`);
}

export async function accountLoginCommand(ctx: CliContext, flags: ParsedFlags): Promise<number> {
  const pkce = generateLoginPkce();
  const server = await openLoginCallbackServer(pkce.state);
  const say = (line: string) => (ctx.json ? ctx.info(line) : ctx.out(line));
  try {
    const authorizeUrl = buildConnectUrl({
      siteUrl: ctx.config.siteUrl,
      redirectUri: server.redirectUri,
      state: pkce.state,
      codeChallenge: pkce.codeChallenge,
      clientName: "job-agent-cli",
    });
    say("Mở URL sau trong trình duyệt để đăng nhập website:");
    say(authorizeUrl);
    say("Đang chờ xác nhận đăng nhập website...");
    if (!flagBool(flags, "no-open")) void openExternalUrl(authorizeUrl);

    const code = await server.waitForCode();
    const exchanged = await exchangeCode({
      siteUrl: ctx.config.siteUrl,
      code,
      codeVerifier: pkce.codeVerifier,
      clientName: "job-agent-cli",
    });
    ctx.secrets.set(SITE_TOKEN_SECRET, exchanged.token);
    let summary: SyncSummary;
    try {
      summary = await runSync({ config: ctx.config, secrets: ctx.secrets });
    } catch (error) {
      ctx.info(
        "Đã lưu token đăng nhập nhưng đồng bộ ban đầu thất bại. Chạy `job-agent account sync` để thử lại.",
      );
      throw error;
    }
    printSyncSummary(ctx, summary);
    return 0;
  } finally {
    await server.close();
  }
}

export async function accountStatusCommand(ctx: CliContext): Promise<number> {
  const status = getAccountStatus({ config: ctx.config, secrets: ctx.secrets });
  if (ctx.json) {
    ctx.out(jsonOutput(status));
    return 0;
  }
  ctx.out(`Website: ${status.siteUrl}`);
  ctx.out(`Đăng nhập: ${status.hasToken ? "có" : "chưa"}`);
  ctx.out(`Tài khoản: ${formatAccount(status.account)}`);
  ctx.out(`Email: ${status.account?.email ?? "-"}`);
  ctx.out(`Việc làm: ${status.jobCount}`);
  ctx.out(`Đồng bộ lúc: ${status.syncedAt ?? "(chưa đồng bộ)"}`);
  ctx.out(`Dữ liệu cũ: ${status.stale ? "có" : "không"}`);
  ctx.out(`Hồ sơ: ${status.profileSummary ?? "-"}`);
  if (status.error) ctx.info(`Lỗi: ${status.error}`);
  return 0;
}

export async function accountSyncCommand(ctx: CliContext): Promise<number> {
  const summary = await runSync({ config: ctx.config, secrets: ctx.secrets });
  printSyncSummary(ctx, summary);
  return 0;
}

export async function accountLogoutCommand(ctx: CliContext): Promise<number> {
  const token = ctx.secrets.get(SITE_TOKEN_SECRET);
  const revoked = token
    ? await revokeSiteToken({ siteUrl: ctx.config.siteUrl, token })
    : false;
  ctx.secrets.unset(SITE_TOKEN_SECRET);
  deleteSyncCache(ctx.config.syncDir);
  if (ctx.json) {
    ctx.out(jsonOutput({ ok: true, siteUrl: ctx.config.siteUrl, revoked }));
  } else {
    ctx.out(revoked ? "Đã đăng xuất website và thu hồi token." : "Đã đăng xuất website.");
  }
  return 0;
}

export async function accountCommand(ctx: CliContext, positionals: string[]): Promise<number> {
  const [sub, ...rest] = positionals;
  if (!sub) throw new ConfigError("Usage: job-agent account <login|status|sync|logout>");
  if (sub === "login") {
    const parsed = parseCommandArgs(rest, { booleans: ["no-open"] });
    if (parsed.positionals.length > 0) {
      throw new ConfigError("Usage: job-agent account login [--no-open]");
    }
    return accountLoginCommand(ctx, parsed.flags);
  }
  if (sub === "status") {
    const parsed = parseCommandArgs(rest, {});
    if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent account status");
    return accountStatusCommand(ctx);
  }
  if (sub === "sync") {
    const parsed = parseCommandArgs(rest, {});
    if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent account sync");
    return accountSyncCommand(ctx);
  }
  if (sub === "logout") {
    const parsed = parseCommandArgs(rest, {});
    if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent account logout");
    return accountLogoutCommand(ctx);
  }
  throw new ConfigError(`Unknown account subcommand "${sub}". Use login, status, sync, or logout.`);
}
