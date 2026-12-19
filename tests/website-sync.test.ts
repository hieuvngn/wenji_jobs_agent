import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import { ConfigError } from "../src/errors";
import {
  buildConnectUrl,
  checkSiteReachable,
  ensureFreshSync,
  exchangeCode,
  generateLoginPkce,
  getAccountStatus,
  revokeSiteToken,
  runSync,
  SITE_TOKEN_SECRET,
} from "../src/integration/website-sync";
import { readSnapshot, writeSnapshot } from "../src/integration/sync-store";
import { SecretStore } from "../src/store/secrets";
import type { RuntimeConfig, SyncSnapshot } from "../src/types";
import { makeJob, makeProfile, makeTempDir } from "./helpers";

const ACCOUNT = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "candidate@example.com",
  name: "Nguyễn Văn A",
};

const PDF_BASE = Buffer.from("%PDF-1.4\nbase cv bytes\n", "utf8");
const PDF_RESUME = Buffer.from("%PDF-1.4\nresume export bytes\n", "utf8");

type MockState = {
  token: string;
  expectedCode: string;
  expectedVerifier: string | null;
  tokenRequests: Array<Record<string, unknown>>;
  syncRequests: Array<{ cursor: string | null; limit: string | null; auth: string | null }>;
  authHeaders: Array<string | null>;
  cvRequests: string[];
  revokedTokens: Array<string | null>;
  failSyncPage2: boolean;
  sync401: boolean;
  cvBaseStatus: number;
  cvBaseBody: Buffer;
  resumeExportStatus: number;
  resumeExportBody: Buffer;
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

async function startMockSite(overrides: Partial<MockState> = {}): Promise<MockSite> {
  const state: MockState = {
    token: "site-token-abcdefghijklmnopqrstuvwxyz",
    expectedCode: "auth-code-1",
    expectedVerifier: null,
    tokenRequests: [],
    syncRequests: [],
    authHeaders: [],
    cvRequests: [],
    revokedTokens: [],
    failSyncPage2: false,
    sync401: false,
    cvBaseStatus: 200,
    cvBaseBody: PDF_BASE,
    resumeExportStatus: 200,
    resumeExportBody: PDF_RESUME,
    ...overrides,
  };

  const profilePage1 = makeProfile({
    ownerUserId: ACCOUNT.id,
    email: ACCOUNT.email,
    name: ACCOUNT.name,
    targetRole: "Kế toán",
    cvBase: {
      id: "cv-base-1",
      version: 1,
      kind: "text",
      content: "Nguyễn Văn A\nKế toán tổng hợp",
      language: "vi",
      originalObjectKey: `${ACCOUNT.id}/cvs/base.pdf`,
    },
    resumeDocuments: [
      {
        id: "doc-1",
        title: "CV chính",
        language: "vi",
        templateId: "classic",
        currentVersion: 2,
        updatedAt: "2026-12-19T09:00:00.000Z",
        data: {},
      },
    ],
    pdfExports: [
      {
        documentId: "doc-1",
        documentVersion: 2,
        templateId: "classic",
        objectKey: `${ACCOUNT.id}/exports/doc-1-v2.pdf`,
      },
      {
        documentId: "doc-1",
        documentVersion: 1,
        templateId: "classic",
        objectKey: `${ACCOUNT.id}/exports/doc-1-v1.pdf`,
      },
    ],
  });
  const job1 = makeJob({ id: "job-1", title: "Kế toán tổng hợp" });
  const job2 = makeJob({ id: "job-2", title: "Kế toán thuế" });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const auth = req.headers.authorization ?? null;
    state.authHeaders.push(auth);
    const sendJson = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };

    if (req.method === "POST" && url.pathname === "/api/job-agent/token") {
      const raw = await readBody(req);
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      state.tokenRequests.push(body);
      if (body.code !== state.expectedCode) {
        sendJson(400, { error: "INVALID_CODE" });
        return;
      }
      if (state.expectedVerifier !== null && body.code_verifier !== state.expectedVerifier) {
        sendJson(400, { error: "INVALID_CODE" });
        return;
      }
      sendJson(200, {
        token: state.token,
        tokenType: "Bearer",
        expiresAt: "2027-03-19T00:00:00.000Z",
        account: ACCOUNT,
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/job-agent/sync") {
      const cursor = url.searchParams.get("cursor");
      state.syncRequests.push({ cursor, limit: url.searchParams.get("limit"), auth });
      if (state.sync401 || auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      if (cursor === "cursor-page-2") {
        if (state.failSyncPage2) {
          sendJson(500, { error: "BOOM" });
          return;
        }
        sendJson(200, {
          version: 1,
          syncedAt: "2026-12-19T10:00:00.000Z",
          account: ACCOUNT,
          profile: null,
          jobs: [job2, job1],
          nextCursor: null,
        });
        return;
      }
      if (cursor) {
        sendJson(400, { error: "INVALID_CURSOR" });
        return;
      }
      sendJson(200, {
        version: 1,
        syncedAt: "2026-12-19T10:00:00.000Z",
        account: ACCOUNT,
        profile: profilePage1,
        jobs: [job1],
        nextCursor: "cursor-page-2",
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/job-agent/cv/base") {
      state.cvRequests.push(`${url.pathname} ${auth}`);
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      if (state.cvBaseStatus !== 200) {
        sendJson(state.cvBaseStatus, { error: "NOT_FOUND" });
        return;
      }
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(state.cvBaseBody);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/job-agent/cv/resumes/")) {
      state.cvRequests.push(`${url.pathname} ${auth}`);
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      if (state.resumeExportStatus !== 200) {
        sendJson(state.resumeExportStatus, { error: "NOT_FOUND" });
        return;
      }
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(state.resumeExportBody);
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

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>ok</html>");
      return;
    }

    sendJson(404, { error: "NOT_FOUND" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("unexpected server address");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const site: MockSite = {
    baseUrl,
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

function makeEnv(siteUrl: string) {
  const homeDir = makeTempDir();
  const config = loadConfig({ env: {}, homeDir, skipEnvFile: true, siteUrl });
  const secrets = new SecretStore(config.secretsPath, config.secretKeyPath);
  return { config, secrets, homeDir };
}

function oldSnapshot(config: RuntimeConfig, overrides: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return {
    version: 1,
    siteUrl: config.siteUrl,
    syncedAt: "2026-12-01T00:00:00.000Z",
    account: ACCOUNT,
    profile: makeProfile({ ownerUserId: ACCOUNT.id }),
    jobs: [makeJob({ id: "old-job" })],
    ...overrides,
  };
}

describe("PKCE and connect URL", () => {
  it("generates a valid S256 PKCE pair and state", () => {
    const pkce = generateLoginPkce();
    expect(pkce.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const expectedChallenge = crypto.createHash("sha256").update(pkce.codeVerifier, "utf8").digest("base64url");
    expect(pkce.codeChallenge).toBe(expectedChallenge);
    expect(generateLoginPkce().state).not.toBe(pkce.state);
  });

  it("builds the website connect URL with encoded params", () => {
    const url = new URL(
      buildConnectUrl({
        siteUrl: "https://jobs.example/",
        redirectUri: "http://127.0.0.1:4310/api/account/callback",
        state: "state-123",
        codeChallenge: "challenge-123",
        clientName: "job-agent CLI",
      }),
    );
    expect(url.origin).toBe("https://jobs.example");
    expect(url.pathname).toBe("/job-agent/connect");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4310/api/account/callback");
    expect(url.searchParams.get("state")).toBe("state-123");
    expect(url.searchParams.get("code_challenge")).toBe("challenge-123");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("client_name")).toBe("job-agent CLI");

    const noName = new URL(
      buildConnectUrl({
        siteUrl: "http://localhost:3000",
        redirectUri: "http://127.0.0.1:4310/api/account/callback",
        state: "s",
        codeChallenge: "c",
      }),
    );
    expect(noName.searchParams.has("client_name")).toBe(false);
  });
});

describe("exchangeCode", () => {
  it("exchanges code + verifier and stores the token encrypted in SecretStore", async () => {
    const pkce = generateLoginPkce();
    const site = await startMockSite({ expectedVerifier: pkce.codeVerifier });
    const result = await exchangeCode({
      siteUrl: site.baseUrl,
      code: "auth-code-1",
      codeVerifier: pkce.codeVerifier,
      clientName: "job-agent-cli",
    });
    expect(result).toEqual({
      token: site.state.token,
      expiresAt: "2027-03-19T00:00:00.000Z",
      account: ACCOUNT,
    });
    expect(site.state.tokenRequests[0]).toMatchObject({
      code: "auth-code-1",
      code_verifier: pkce.codeVerifier,
      client_name: "job-agent-cli",
    });

    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, result.token);
    expect(secrets.get(SITE_TOKEN_SECRET)).toBe(result.token);
    const files = fs.readdirSync(config.homeDir);
    for (const file of files) {
      const full = path.join(config.homeDir, file);
      if (!fs.statSync(full).isFile()) continue;
      expect(fs.readFileSync(full, "utf8")).not.toContain(result.token);
    }
  });

  it("throws ConfigError when the website rejects the code", async () => {
    const site = await startMockSite();
    await expect(
      exchangeCode({ siteUrl: site.baseUrl, code: "wrong", codeVerifier: "verifier" }),
    ).rejects.toBeInstanceOf(ConfigError);
  });
});

describe("runSync", () => {
  it("downloads all pages + CV PDFs and writes snapshot and objects with the token header", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);

    const summary = await runSync({ config, secrets });
    expect(summary).toEqual({
      syncedAt: "2026-12-19T10:00:00.000Z",
      account: ACCOUNT,
      jobCount: 2,
      warnings: [],
    });

    const snapshot = readSnapshot(config.syncDir);
    expect(snapshot).not.toBeNull();
    expect(snapshot!.version).toBe(1);
    expect(snapshot!.siteUrl).toBe(site.baseUrl);
    expect(snapshot!.syncedAt).toBe("2026-12-19T10:00:00.000Z");
    expect(snapshot!.account).toEqual(ACCOUNT);
    expect(snapshot!.jobs.map((job) => job.id)).toEqual(["job-1", "job-2"]);
    expect(snapshot!.profile?.ownerUserId).toBe(ACCOUNT.id);
    expect(snapshot!.profile?.resumeDocuments).toHaveLength(1);

    expect(site.state.syncRequests).toHaveLength(2);
    expect(site.state.syncRequests[0]).toMatchObject({ cursor: null, limit: "200", auth: `Bearer ${site.state.token}` });
    expect(site.state.syncRequests[1]).toMatchObject({ cursor: "cursor-page-2", limit: "200", auth: `Bearer ${site.state.token}` });
    expect(site.state.authHeaders.every((header) => header === `Bearer ${site.state.token}`)).toBe(true);

    const basePath = path.join(config.syncObjectsDir, ACCOUNT.id, "cvs", "base.pdf");
    const resumePath = path.join(config.syncObjectsDir, ACCOUNT.id, "exports", "doc-1-v2.pdf");
    expect(fs.readFileSync(basePath)).toEqual(PDF_BASE);
    expect(fs.readFileSync(resumePath)).toEqual(PDF_RESUME);
    expect(fs.existsSync(path.join(config.syncObjectsDir, ACCOUNT.id, "exports", "doc-1-v1.pdf"))).toBe(false);
    expect(fs.statSync(basePath).mode & 0o777).toBe(0o600);
    expect(site.state.cvRequests.some((line) => line.startsWith("/api/job-agent/cv/base "))).toBe(true);
    expect(site.state.cvRequests.some((line) => line.startsWith("/api/job-agent/cv/resumes/doc-1/export "))).toBe(true);
  });

  it("requires a stored token", async () => {
    const { config, secrets } = makeEnv("http://127.0.0.1:1");
    await expect(runSync({ config, secrets })).rejects.toThrow(/Chưa đăng nhập website/);
  });

  it("throws ConfigError with re-login message on 401 and keeps the old snapshot", async () => {
    const site = await startMockSite({ sync401: true });
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);
    const existing = oldSnapshot(config);
    writeSnapshot(config.syncDir, existing);

    await expect(runSync({ config, secrets })).rejects.toThrow(/Hãy đăng nhập lại\./);
    expect(readSnapshot(config.syncDir)).toEqual(existing);
  });

  it("keeps the old snapshot when a later page fails", async () => {
    const site = await startMockSite({ failSyncPage2: true });
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);
    const existing = oldSnapshot(config);
    writeSnapshot(config.syncDir, existing);

    await expect(runSync({ config, secrets })).rejects.toBeInstanceOf(ConfigError);
    expect(readSnapshot(config.syncDir)).toEqual(existing);
    expect(fs.existsSync(config.syncObjectsDir)).toBe(false);
  });

  it("skips 404 CV PDFs without warnings and writes the snapshot", async () => {
    const site = await startMockSite({ cvBaseStatus: 404, resumeExportStatus: 404 });
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);

    const summary = await runSync({ config, secrets });
    expect(summary.warnings).toEqual([]);
    expect(summary.jobCount).toBe(2);
    expect(readSnapshot(config.syncDir)).not.toBeNull();
    expect(fs.existsSync(path.join(config.syncObjectsDir, ACCOUNT.id, "cvs", "base.pdf"))).toBe(false);
  });

  it("adds a warning and does not write non-PDF bytes", async () => {
    const site = await startMockSite({ cvBaseBody: Buffer.from("<html>not a pdf</html>") });
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);

    const summary = await runSync({ config, secrets });
    expect(summary.warnings).toHaveLength(1);
    expect(summary.warnings[0]).toContain("PDF");
    expect(fs.existsSync(path.join(config.syncObjectsDir, ACCOUNT.id, "cvs", "base.pdf"))).toBe(false);
    expect(readSnapshot(config.syncDir)).not.toBeNull();
  });
});

describe("revokeSiteToken", () => {
  it("calls the revoke endpoint with the bearer token", async () => {
    const site = await startMockSite();
    const result = await revokeSiteToken({ siteUrl: site.baseUrl, token: site.state.token });
    expect(result).toBe(true);
    expect(site.state.revokedTokens).toEqual([`Bearer ${site.state.token}`]);
  });

  it("returns false on HTTP or network failures", async () => {
    const site = await startMockSite();
    expect(await revokeSiteToken({ siteUrl: site.baseUrl, token: "wrong-token" })).toBe(false);
    expect(await revokeSiteToken({ siteUrl: "http://127.0.0.1:1", token: site.state.token })).toBe(false);
  });
});

describe("checkSiteReachable", () => {
  it("reports reachable website and unreachable errors", async () => {
    const site = await startMockSite();
    const ok = await checkSiteReachable(site.baseUrl);
    expect(ok.ok).toBe(true);
    expect(ok.detail).toContain("200");

    const bad = await checkSiteReachable("http://127.0.0.1:1");
    expect(bad.ok).toBe(false);
    expect(bad.detail.length).toBeGreaterThan(0);
  });
});

describe("getAccountStatus", () => {
  it("reports snapshot details, staleness by TTL, and never calls the network", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);

    const empty = getAccountStatus({ config, secrets });
    expect(empty).toMatchObject({
      hasToken: true,
      account: null,
      siteUrl: site.baseUrl,
      syncedAt: null,
      stale: true,
      jobCount: 0,
      profileSummary: null,
      error: null,
    });

    writeSnapshot(config.syncDir, oldSnapshot(config));
    const stale = getAccountStatus({ config, secrets });
    expect(stale.stale).toBe(true);
    expect(stale.account).toEqual(ACCOUNT);
    expect(stale.jobCount).toBe(1);
    expect(stale.profileSummary).toContain("Kế toán");

    const freshSnapshot = oldSnapshot(config, { syncedAt: new Date().toISOString() });
    writeSnapshot(config.syncDir, freshSnapshot);
    const fresh = getAccountStatus({ config, secrets });
    expect(fresh.stale).toBe(false);
    expect(fresh.syncedAt).toBe(freshSnapshot.syncedAt);

    // no network request was made against the mock server
    expect(site.state.authHeaders).toHaveLength(0);
    expect(site.state.syncRequests).toHaveLength(0);
  });

  it("reports a missing token", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    expect(getAccountStatus({ config, secrets }).hasToken).toBe(false);
  });
});

describe("ensureFreshSync", () => {
  it("does not touch the network when the snapshot is fresh", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);
    writeSnapshot(config.syncDir, oldSnapshot(config, { syncedAt: new Date().toISOString() }));

    expect(await ensureFreshSync({ config, secrets })).toEqual({ synced: false });
    expect(site.state.syncRequests).toHaveLength(0);
    expect(site.state.authHeaders).toHaveLength(0);
  });

  it("warns and uses the old snapshot when there is no token", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);

    expect(await ensureFreshSync({ config, secrets })).toEqual({ synced: false });

    writeSnapshot(config.syncDir, oldSnapshot(config));
    expect(await ensureFreshSync({ config, secrets })).toEqual({
      synced: false,
      warning: "Chưa đăng nhập website; đang dùng dữ liệu đồng bộ cũ.",
    });
  });

  it("keeps the old snapshot with a warning when the server is down", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);
    const existing = oldSnapshot(config);
    writeSnapshot(config.syncDir, existing);

    const result = await ensureFreshSync({
      config: { ...config, siteUrl: "http://127.0.0.1:1" },
      secrets,
    });
    expect(result.synced).toBe(false);
    expect(result.warning).toBeTruthy();
    expect(result.warning).toContain("dữ liệu đồng bộ cũ");
    expect(readSnapshot(config.syncDir)).toEqual(existing);
  });

  it("rethrows when there is no snapshot to fall back to", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);

    await expect(
      ensureFreshSync({ config: { ...config, siteUrl: "http://127.0.0.1:1" }, secrets }),
    ).rejects.toThrow();
  });

  it("syncs when the snapshot is stale and the website is reachable", async () => {
    const site = await startMockSite();
    const { config, secrets } = makeEnv(site.baseUrl);
    secrets.set(SITE_TOKEN_SECRET, site.state.token);
    writeSnapshot(config.syncDir, oldSnapshot(config));

    expect(await ensureFreshSync({ config, secrets })).toEqual({ synced: true });
    expect(readSnapshot(config.syncDir)?.jobs.map((job) => job.id)).toEqual(["job-1", "job-2"]);
  });
});
