import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureHomeDirs, loadConfig } from "../src/config";
import { ConfigError } from "../src/errors";
import { createRedactor, SecretStore } from "../src/store/secrets";
import { StateStore } from "../src/store/state-store";
import type { PlatformGateway } from "../src/integration/gateway";
import { SITE_TOKEN_SECRET } from "../src/integration/website-sync";
import { readSnapshot, writeSnapshot } from "../src/integration/sync-store";
import type { CliContext } from "../src/commands/common";
import { accountCommand, openLoginCallbackServer } from "../src/commands/account";
import { main } from "../src/cli";
import { makeJob, makeProfile, makeTempDir } from "./helpers";

const ACCOUNT = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "candidate@example.com",
  name: "Nguyễn Văn A",
};

const SYNCED_AT = "2026-12-19T10:00:00.000Z";
const PDF_BYTES = Buffer.from("%PDF-1.4\nbase cv bytes\n", "utf8");

type MockState = {
  token: string;
  tokenRequests: Array<Record<string, unknown>>;
  syncRequests: Array<{ auth: string | null }>;
  revokedTokens: Array<string | null>;
};

type MockSite = {
  baseUrl: string;
  state: MockState;
  close: () => Promise<void>;
};

const openSites: MockSite[] = [];

afterEach(async () => {
  while (openSites.length > 0) {
    await openSites.pop()!.close();
  }
});

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

async function startMockSite(): Promise<MockSite> {
  const state: MockState = {
    token: "site-token-abcdefghijklmnopqrstuvwxyz",
    tokenRequests: [],
    syncRequests: [],
    revokedTokens: [],
  };
  const profile = makeProfile({ ownerUserId: ACCOUNT.id });
  const job = makeJob({ id: "job-1", title: "Kế toán tổng hợp" });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const auth = req.headers.authorization ?? null;
    const sendJson = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };

    if (req.method === "POST" && url.pathname === "/api/job-agent/token") {
      const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
      state.tokenRequests.push(body);
      sendJson(200, {
        token: state.token,
        tokenType: "Bearer",
        expiresAt: "2027-03-19T00:00:00.000Z",
        account: ACCOUNT,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/job-agent/sync") {
      state.syncRequests.push({ auth });
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      sendJson(200, {
        version: 1,
        syncedAt: SYNCED_AT,
        account: ACCOUNT,
        profile,
        jobs: [job],
        nextCursor: null,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/job-agent/cv/base") {
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(PDF_BYTES);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/job-agent/cv/resumes/")) {
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      sendJson(404, { error: "NOT_FOUND" });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/job-agent/revoke") {
      state.revokedTokens.push(auth);
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    sendJson(404, { error: "NOT_FOUND" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("unexpected server address");
  const site: MockSite = {
    baseUrl: `http://127.0.0.1:${address.port}`,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
  openSites.push(site);
  return site;
}

function makeOutputBuffer() {
  const lines: string[] = [];
  const waiters: Array<{ predicate: (line: string) => boolean; resolve: (line: string) => void }> = [];
  return {
    lines,
    push(line: string): void {
      lines.push(line);
      for (let index = waiters.length - 1; index >= 0; index -= 1) {
        const waiter = waiters[index]!;
        if (waiter.predicate(line)) {
          waiters.splice(index, 1);
          waiter.resolve(line);
        }
      }
    },
    waitFor(predicate: (line: string) => boolean): Promise<string> {
      const existing = lines.find(predicate);
      if (existing !== undefined) return Promise.resolve(existing);
      const { promise, resolve } = Promise.withResolvers<string>();
      waiters.push({ predicate, resolve });
      return promise;
    },
  };
}

function makeContext(siteUrl: string, options: { json?: boolean } = {}) {
  const home = makeTempDir();
  const config = loadConfig({ env: {}, homeDir: home, skipEnvFile: true, siteUrl });
  ensureHomeDirs(config);
  const store = new StateStore(config.statePath);
  const secrets = new SecretStore(config.secretsPath, config.secretKeyPath);
  const gateway: PlatformGateway = {
    listJobs: async () => [],
    countJobs: async () => 0,
    getJob: async () => null,
    getCandidateProfile: async () => makeProfile(),
    close: async () => undefined,
  };
  const out = makeOutputBuffer();
  const infoLines: string[] = [];
  const ctx: CliContext = {
    config,
    store,
    secrets,
    redactor: createRedactor(),
    gateway,
    json: Boolean(options.json),
    out: (line) => out.push(line),
    info: (line) => infoLines.push(line),
    close: async () => undefined,
  };
  return { ctx, outLines: out.lines, out, infoLines, home };
}

describe("account login", () => {
  it("completes PKCE login, stores token, and syncs the snapshot", async () => {
    const site = await startMockSite();
    const { ctx, outLines, out } = makeContext(site.baseUrl);

    const promise = accountCommand(ctx, ["login", "--no-open"]);
    const isConnectUrl = (line: string) => line.startsWith(`${site.baseUrl}/job-agent/connect?`);
    const urlLine = await out.waitFor(isConnectUrl);
    const authorizeUrl = new URL(urlLine);
    expect(authorizeUrl.searchParams.get("client_name")).toBe("job-agent-cli");
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    const redirectUri = authorizeUrl.searchParams.get("redirect_uri")!;
    const state = authorizeUrl.searchParams.get("state")!;
    const codeChallenge = authorizeUrl.searchParams.get("code_challenge")!;

    const callback = new URL(redirectUri);
    callback.searchParams.set("code", "fake-code");
    callback.searchParams.set("state", state);
    const response = await fetch(callback);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Đăng nhập thành công");

    expect(await promise).toBe(0);
    expect(site.state.tokenRequests).toHaveLength(1);
    expect(site.state.tokenRequests[0]!.code).toBe("fake-code");
    const verifier = String(site.state.tokenRequests[0]!.code_verifier);
    expect(crypto.createHash("sha256").update(verifier, "utf8").digest("base64url")).toBe(codeChallenge);

    expect(ctx.secrets.get(SITE_TOKEN_SECRET)).toBe(site.state.token);
    const snapshot = readSnapshot(ctx.config.syncDir);
    expect(snapshot?.account).toEqual(ACCOUNT);
    expect(snapshot?.jobs.map((job) => job.id)).toEqual(["job-1"]);

    const output = outLines.join("\n");
    expect(output).toContain(ACCOUNT.email);
    expect(output).toContain(SYNCED_AT);
  });

  it("ignores a callback with the wrong state and still completes with the valid callback", async () => {
    const site = await startMockSite();
    const { ctx, out } = makeContext(site.baseUrl);

    const promise = accountCommand(ctx, ["login", "--no-open"]);
    const isConnectUrl = (line: string) => line.startsWith(`${site.baseUrl}/job-agent/connect?`);
    const urlLine = await out.waitFor(isConnectUrl);
    const authorizeUrl = new URL(urlLine);
    const redirectUri = authorizeUrl.searchParams.get("redirect_uri")!;
    const state = authorizeUrl.searchParams.get("state")!;

    const stray = new URL(redirectUri);
    stray.searchParams.set("code", "fake-code");
    stray.searchParams.set("state", "wrong-state");
    const strayResponse = await fetch(stray);
    expect(strayResponse.status).toBe(400);
    expect(site.state.tokenRequests).toHaveLength(0);

    const callback = new URL(redirectUri);
    callback.searchParams.set("code", "fake-code");
    callback.searchParams.set("state", state);
    const response = await fetch(callback);
    expect(response.status).toBe(200);

    expect(await promise).toBe(0);
    expect(site.state.tokenRequests).toHaveLength(1);
    expect(ctx.secrets.get(SITE_TOKEN_SECRET)).toBe(site.state.token);
    expect(readSnapshot(ctx.config.syncDir)?.jobs.map((job) => job.id)).toEqual(["job-1"]);
  });

  it("prints Đã từ chối cấp quyền when consent is denied", async () => {
    const site = await startMockSite();
    const { ctx, out } = makeContext(site.baseUrl);

    const promise = accountCommand(ctx, ["login", "--no-open"]);
    const rejection = expect(promise).rejects.toThrow("Đã từ chối cấp quyền");
    const isConnectUrl = (line: string) => line.startsWith(`${site.baseUrl}/job-agent/connect?`);
    const urlLine = await out.waitFor(isConnectUrl);
    const authorizeUrl = new URL(urlLine);
    const redirectUri = authorizeUrl.searchParams.get("redirect_uri")!;
    const state = authorizeUrl.searchParams.get("state")!;

    const callback = new URL(redirectUri);
    callback.searchParams.set("error", "access_denied");
    callback.searchParams.set("state", state);
    const response = await fetch(callback);
    expect(response.status).toBe(400);
    await rejection;

    expect(site.state.tokenRequests).toHaveLength(0);
    expect(ctx.secrets.get(SITE_TOKEN_SECRET)).toBeNull();
    expect(readSnapshot(ctx.config.syncDir)).toBeNull();
  });

  it("times out the login callback server", async () => {
    vi.useFakeTimers();
    const server = await openLoginCallbackServer("expected-state", 5_000);
    try {
      const rejection = expect(server.waitForCode()).rejects.toThrow("Hết thời gian đăng nhập website.");
      vi.advanceTimersByTime(5_000);
      await rejection;
    } finally {
      await server.close();
      vi.useRealTimers();
    }
  });
});

describe("account status", () => {
  it("prints account, email, job count and syncedAt", async () => {
    const site = await startMockSite();
    const { ctx, outLines } = makeContext(site.baseUrl);
    ctx.secrets.set(SITE_TOKEN_SECRET, site.state.token);
    writeSnapshot(ctx.config.syncDir, {
      version: 1,
      siteUrl: site.baseUrl,
      syncedAt: SYNCED_AT,
      account: ACCOUNT,
      profile: makeProfile({ ownerUserId: ACCOUNT.id }),
      jobs: [makeJob({ id: "job-1" })],
    });

    expect(await accountCommand(ctx, ["status"])).toBe(0);
    const output = outLines.join("\n");
    expect(output).toContain(ACCOUNT.name);
    expect(output).toContain(ACCOUNT.email);
    expect(output).toContain("1");
    expect(output).toContain(SYNCED_AT);
  });

  it("supports --json without leaking the token", async () => {
    const site = await startMockSite();
    const { ctx, outLines } = makeContext(site.baseUrl, { json: true });
    ctx.secrets.set(SITE_TOKEN_SECRET, site.state.token);
    writeSnapshot(ctx.config.syncDir, {
      version: 1,
      siteUrl: site.baseUrl,
      syncedAt: SYNCED_AT,
      account: ACCOUNT,
      profile: makeProfile({ ownerUserId: ACCOUNT.id }),
      jobs: [makeJob({ id: "job-1" })],
    });

    expect(await accountCommand(ctx, ["status"])).toBe(0);
    const raw = outLines.join("\n");
    const parsed = JSON.parse(raw);
    expect(parsed).toMatchObject({
      hasToken: true,
      account: ACCOUNT,
      siteUrl: site.baseUrl,
      syncedAt: SYNCED_AT,
      jobCount: 1,
    });
    expect(parsed.profileSummary).toContain("Kế toán");
    expect(raw).not.toContain(site.state.token);
  });
});

describe("account sync and logout", () => {
  it("syncs and prints a summary", async () => {
    const site = await startMockSite();
    const { ctx, outLines } = makeContext(site.baseUrl);
    ctx.secrets.set(SITE_TOKEN_SECRET, site.state.token);

    expect(await accountCommand(ctx, ["sync"])).toBe(0);
    expect(site.state.syncRequests[0]?.auth).toBe(`Bearer ${site.state.token}`);
    expect(readSnapshot(ctx.config.syncDir)?.jobs.map((job) => job.id)).toEqual(["job-1"]);
    const output = outLines.join("\n");
    expect(output).toContain(ACCOUNT.email);
    expect(output).toContain(SYNCED_AT);
  });

  it("revokes the token, clears secrets and removes the sync cache", async () => {
    const site = await startMockSite();
    const { ctx, outLines } = makeContext(site.baseUrl);
    ctx.secrets.set(SITE_TOKEN_SECRET, site.state.token);
    expect(await accountCommand(ctx, ["sync"])).toBe(0);
    expect(readSnapshot(ctx.config.syncDir)).not.toBeNull();

    outLines.length = 0;
    expect(await accountCommand(ctx, ["logout"])).toBe(0);
    expect(site.state.revokedTokens).toEqual([`Bearer ${site.state.token}`]);
    expect(ctx.secrets.get(SITE_TOKEN_SECRET)).toBeNull();
    expect(readSnapshot(ctx.config.syncDir)).toBeNull();
    expect(fs.existsSync(ctx.config.syncDir)).toBe(false);
    expect(outLines.join("\n")).toContain("đăng xuất");
  });
});

describe("CLI dispatch", () => {
  it("dispatches account commands and documents them in help", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await main(["--help"])).toBe(0);
      expect(logSpy.mock.calls.join("\n")).toContain("account login");

      logSpy.mockClear();
      expect(await main(["account", "status", "--json", "--home", makeTempDir()])).toBe(0);
      const parsed = JSON.parse(logSpy.mock.calls.map((call) => call.join(" ")).join("\n"));
      expect(parsed.hasToken).toBe(false);
      expect(parsed.jobCount).toBe(0);
    } finally {
      logSpy.mockRestore();
    }
  });
});
