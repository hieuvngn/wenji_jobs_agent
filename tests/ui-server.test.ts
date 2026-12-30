import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BrowserSession, BrowserOpenOptions } from "../src/browser/session";
import type { BrowserBinaryResolution, ResolveBrowserBinaryOptions } from "../src/browser/resolver";
import { ensureHomeDirs, loadConfig, writeConfigFile } from "../src/config";
import { createRedactor, SecretStore } from "../src/store/secrets";
import { StateStore } from "../src/store/state-store";
import type { ApplicationRunDeps } from "../src/engine/application-runner";
import { CancelledError } from "../src/errors";
import type { PlatformGateway } from "../src/integration/gateway";
import { readSnapshot, writeSnapshot } from "../src/integration/sync-store";
import { SITE_TOKEN_SECRET } from "../src/integration/website-sync";
import { startUiServer, type StartedUiServer, type UiRunSnapshot } from "../src/ui/server";
import type { BrowserEngine, CandidateProfile, JobPosting, JobQuery } from "../src/types";
import { makeJob, makeProfile, makeTempDir } from "./helpers";

class FakeGateway implements PlatformGateway {
  constructor(
    public jobs: JobPosting[],
    public profile: CandidateProfile,
  ) {}

  async listJobs(query: JobQuery = {}): Promise<JobPosting[]> {
    const limit = query.limit ?? 30;
    const offset = Math.max(0, query.offset ?? 0);
    return this.jobs
      .filter((job) => !query.source || job.source === query.source)
      .filter((job) => !query.query || `${job.title} ${job.company}`.toLowerCase().includes(query.query.toLowerCase()))
      .slice(offset, offset + limit);
  }

  async countJobs(query: JobQuery = {}): Promise<number> {
    return this.jobs
      .filter((job) => !query.source || job.source === query.source)
      .filter((job) => !query.query || `${job.title} ${job.company}`.toLowerCase().includes(query.query.toLowerCase())).length;
  }

  async getJob(id: string): Promise<JobPosting | null> {
    return this.jobs.find((job) => job.listingId === id || job.id === id) ?? null;
  }

  async getCandidateProfile(): Promise<CandidateProfile> {
    return this.profile;
  }

  async close(): Promise<void> {
    // no-op
  }
}

const TOKEN = "test-token-0123456789abcdef0123456789abcdef";

const ACCOUNT = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "candidate@example.com",
  name: "Nguyễn Văn A",
};

type MockWebsiteState = {
  token: string;
  expectedCode: string;
  expectedChallenge: string | null;
  tokenRequests: Array<Record<string, unknown>>;
  syncRequests: Array<{ auth: string | null }>;
  revokedTokens: Array<string | null>;
  failSync: boolean;
  syncedAt: string;
  jobs: JobPosting[];
};

type MockWebsite = {
  baseUrl: string;
  state: MockWebsiteState;
  close: () => Promise<void>;
};

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

async function startMockWebsite(): Promise<MockWebsite> {
  const state: MockWebsiteState = {
    token: "site-token-ui-test-abcdefghijklmnopqrstuvwxyz",
    expectedCode: "ui-auth-code-1",
    expectedChallenge: null,
    tokenRequests: [],
    syncRequests: [],
    revokedTokens: [],
    failSync: false,
    syncedAt: new Date().toISOString(),
    jobs: [makeJob({ id: "job-ui-1" })],
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const sendJson = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.method === "POST" && url.pathname === "/api/job-agent/token") {
      const body = JSON.parse((await readRequestBody(req)) || "{}") as Record<string, unknown>;
      state.tokenRequests.push(body);
      const verifier = typeof body.code_verifier === "string" ? body.code_verifier : "";
      const challenge = crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
      if (body.code !== state.expectedCode || challenge !== state.expectedChallenge) {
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
      const auth = req.headers.authorization ?? null;
      state.syncRequests.push({ auth });
      if (state.failSync) {
        sendJson(500, { error: "BOOM" });
        return;
      }
      if (auth !== `Bearer ${state.token}`) {
        sendJson(401, { error: "UNAUTHENTICATED" });
        return;
      }
      sendJson(200, {
        version: 1,
        syncedAt: state.syncedAt,
        account: ACCOUNT,
        profile: null,
        jobs: state.jobs,
        nextCursor: null,
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/job-agent/revoke") {
      const auth = req.headers.authorization ?? null;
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
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", () => listening.resolve());
  await listening.promise;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("unexpected mock website address");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    state,
    close: () => {
      const closed = Promise.withResolvers<void>();
      server.close(() => closed.resolve());
      server.closeAllConnections?.();
      return closed.promise;
    },
  };
}

function fakeRunnerDeps(): ApplicationRunDeps {
  return {
    openBrowser: async () => ({ close: async () => undefined }) as unknown as BrowserSession,
    applyJobFn: async (_deps, input) => {
      const report = {
        status: "ready" as const,
        blockedBy: "none" as const,
        summary: "Form filled and ready",
        submitSelector: "#send",
        steps: 2,
      };
      const approved = input.autoSubmit ? true : await input.confirmSubmit(report);
      const base = {
        steps: 2,
        platform: input.adapter?.id ?? "generic",
        applyUrl: input.job.url,
      };
      if (!approved) {
        return {
          ...base,
          status: "requires_action" as const,
          reason: "submit_declined",
          summary: "Form filled but submission was not confirmed; nothing was sent.",
          submitAttempted: false,
        };
      }
      const screenshotPath = path.join(input.screenshotDir, `${input.job.id}.png`);
      fs.mkdirSync(input.screenshotDir, { recursive: true });
      fs.writeFileSync(screenshotPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const confirmation = {
        verdict: "submitted" as const,
        evidence: "Thank you for applying!",
        finalUrl: input.job.url,
        screenshotPath,
        pageTextExcerpt: "Thank you for applying!",
        checkedAt: new Date().toISOString(),
      };
      return {
        ...base,
        status: "applied" as const,
        reason: "submitted",
        summary: "Applied and confirmed by the site: Thank you for applying!",
        submitAttempted: true,
        confirmation,
        screenshotPath,
      };
    },
  };
}

describe("standalone local UI server", () => {
  let started: StartedUiServer | null = null;
  let home = "";
  let gateway: FakeGateway;
  const extraClosers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    if (started) await started.close();
    started = null;
    while (extraClosers.length > 0) await extraClosers.pop()!();
  });

  async function openMockWebsite(): Promise<MockWebsite> {
    const site = await startMockWebsite();
    extraClosers.push(site.close);
    return site;
  }

  async function beginWebsiteLogin(site: MockWebsite): Promise<{ state: string; authorizeUrl: URL }> {
    const res = await api("/api/account/login/start", { method: "POST", body: {} });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { authorizeUrl: string };
    const parsed = new URL(data.authorizeUrl);
    const state = parsed.searchParams.get("state");
    expect(state).toBeTruthy();
    site.state.expectedChallenge = parsed.searchParams.get("code_challenge");
    return { state: state!, authorizeUrl: parsed };
  }

  async function completeWebsiteLogin(site: MockWebsite): Promise<string> {
    const { state } = await beginWebsiteLogin(site);
    const base = started!.url.split("/?")[0];
    const callback = await fetch(
      `${base}/api/account/callback?code=${encodeURIComponent(site.state.expectedCode)}&state=${encodeURIComponent(state)}`,
      { redirect: "manual" },
    );
    expect(callback.status).toBe(302);
    return callback.headers.get("location") ?? "";
  }

  async function startHarness(
    options: {
      jobs?: JobPosting[];
      profile?: CandidateProfile;
      runnerDeps?: ApplicationRunDeps;
      env?: NodeJS.ProcessEnv;
      launchBrowser?: (options: BrowserOpenOptions) => Promise<BrowserSession>;
      resolveBrowser?: (engine: BrowserEngine, options?: ResolveBrowserBinaryOptions) => BrowserBinaryResolution;
      externalOpener?: (url: string) => void | Promise<void>;
      config?: Parameters<typeof writeConfigFile>[1];
    } = {},
  ) {
    home = makeTempDir();
    writeConfigFile(home, options.config ?? {});
    const env: NodeJS.ProcessEnv = { JOB_AGENT_SITE_URL: "http://127.0.0.1:1", ...(options.env ?? {}) };
    gateway = new FakeGateway(options.jobs ?? [makeJob()], options.profile ?? makeProfile());
    started = await startUiServer({
      port: 0,
      openBrowser: false,
      token: TOKEN,
      configOverrides: { homeDir: home, skipEnvFile: true, env },
      contextFactory: (overrides) => {
        const config = loadConfig({
          ...overrides,
          homeDir: home,
          env,
          skipEnvFile: true,
        });
        ensureHomeDirs(config);
        const store = new StateStore(config.statePath);
        const secrets = new SecretStore(config.secretsPath, config.secretKeyPath);
        const redactor = createRedactor([...secrets.valuesForRedaction(), config.llm.apiKey ?? ""]);
        return {
          config,
          store,
          secrets,
          redactor,
          gateway,
          json: false,
          out: () => undefined,
          info: () => undefined,
          close: async () => undefined,
        };
      },
      runnerDeps: options.runnerDeps ?? fakeRunnerDeps(),
      // Never launch the developer's real browser from the UI test harness;
      // the opener itself is covered by external-opener.test.ts.
      externalOpener: options.externalOpener ?? (async () => {}),
      ...(options.launchBrowser ? { launchBrowser: options.launchBrowser } : {}),
      ...(options.resolveBrowser ? { resolveBrowser: options.resolveBrowser } : {}),
    });
    return started;
  }

  async function api(pathname: string, options: { method?: string; body?: unknown; token?: string | null; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.token !== null) headers["x-job-agent-token"] = options.token ?? TOKEN;
    return fetch(`${started!.url.split("/?")[0]}${pathname}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  }

  function isRunSnapshot(value: unknown): value is UiRunSnapshot {
    return Boolean(
      value &&
        typeof value === "object" &&
        "id" in value &&
        typeof value.id === "string" &&
        "status" in value &&
        typeof value.status === "string",
    );
  }

  function waitForRun(predicate: (run: UiRunSnapshot) => boolean): Promise<UiRunSnapshot> {
    const app = started!.app;
    const current = app.getRunSnapshot();
    if (current && predicate(current)) return Promise.resolve(current);
    return new Promise((resolve) => {
      const unsubscribe = app.subscribe((event) => {
        if (event.type !== "run") return;
        const run = event.data;
        if (isRunSnapshot(run) && predicate(run)) {
          unsubscribe();
          resolve(run);
        }
      });
    });
  }

  it("requires the one-time token, serves the static UI and sets an HttpOnly cookie", async () => {
    const server = await startHarness();
    const base = server.url.split("/?")[0];
    const denied = await fetch(`${base}/`);
    expect(denied.status).toBe(403);
    const unauthorized = await api("/api/overview", { token: null });
    expect(unauthorized.status).toBe(401);
    const tokenPage = await fetch(`${base}/?token=${TOKEN}`);
    expect(tokenPage.status).toBe(200);
    expect(tokenPage.headers.get("set-cookie")).toContain("ja_session=");
    expect(tokenPage.headers.get("set-cookie")).toContain("HttpOnly");
    expect(await tokenPage.text()).toContain('<script src="/app.js"');
    const script = await fetch(`${base}/app.js`);
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("javascript");
    const overview = await api("/api/overview");
    expect(overview.status).toBe(200);
    const data = (await overview.json()) as Record<string, any>;
    expect(data.app.version).toBe("1.3.0");
    expect(data.account.hasToken).toBe(false);
    expect(data.account.account).toBeNull();
    expect(data.account.siteUrl).toBe("http://127.0.0.1:1");
    expect(data.llm.configured).toBe(false);
    expect(data.profile.name).toBe("Nguyễn Văn A");
    expect(data.platforms.length).toBeGreaterThan(10);
    const siteCheck = (data.doctor.checks as Array<{ name: string; status: string; detail: string }>).find(
      (check) => check.name === "site",
    );
    expect(siteCheck?.status).toBe("warn");
    expect(siteCheck?.detail).toContain("job-agent doctor");
  });

  it("paginates jobs with offset and returns the total match count", async () => {
    const jobs = Array.from({ length: 35 }, (_, index) =>
      makeJob({ id: `job-page-${index}`, listingId: `job-page-${index}` }),
    );
    await startHarness({ jobs });

    const first = await api("/api/jobs?limit=30&offset=0");
    expect(first.status).toBe(200);
    const firstData = (await first.json()) as {
      jobs: Array<{ id: string }>;
      total: number;
      offset: number;
      limit: number;
      hasMore: boolean;
    };
    expect(firstData.total).toBe(35);
    expect(firstData.jobs).toHaveLength(30);
    expect(firstData.offset).toBe(0);
    expect(firstData.limit).toBe(30);
    expect(firstData.hasMore).toBe(true);

    const second = await api("/api/jobs?limit=30&offset=30");
    const secondData = (await second.json()) as typeof firstData;
    expect(secondData.jobs).toHaveLength(5);
    expect(secondData.offset).toBe(30);
    expect(secondData.hasMore).toBe(false);
    expect(secondData.jobs[0]!.id).toBe("job-page-30");

    const invalid = await api("/api/jobs?offset=-1");
    expect(invalid.status).toBe(400);
  });

  it("saves editable profile basics only on the local machine", async () => {
    await startHarness();
    const save = await api("/api/profile/local", {
      method: "POST",
      body: {
        name: "  Tên Trên Máy  ",
        email: "local@example.com",
        phone: "0901234567",
        location: "Đà Nẵng",
        headline: "Backend Developer",
        website: "https://me.example",
        targetRole: "Backend",
        targetLocation: "Remote",
        desiredSalary: "35 triệu",
      },
    });
    expect(save.status).toBe(200);
    const saved = (await save.json()) as { profileLocal: { count: number; overrides: Record<string, string> } };
    expect(saved.profileLocal.count).toBe(9);
    expect(saved.profileLocal.overrides.name).toBe("Tên Trên Máy");
    const localFile = path.join(home, "profile.local.json");
    expect(fs.existsSync(localFile)).toBe(true);
    expect(JSON.parse(fs.readFileSync(localFile, "utf8")).phone).toBe("0901234567");

    const overview = (await (await api("/api/overview")).json()) as {
      profile: { name: string; email: string; targetRole: string; targetLocation: string; desiredSalary: string };
    };
    expect(overview.profile.name).toBe("Tên Trên Máy");
    expect(overview.profile.email).toBe("local@example.com");
    expect(overview.profile.targetRole).toBe("Backend");
    expect(overview.profile.targetLocation).toBe("Remote");
    expect(overview.profile.desiredSalary).toBe("35 triệu");

    const settings = (await (await api("/api/settings")).json()) as {
      profileLocal: { count: number; overrides: Record<string, string> };
      answers: { derived: Record<string, string> };
    };
    expect(settings.profileLocal.overrides.location).toBe("Đà Nẵng");
    expect(settings.answers.derived.phone).toBe("0901234567");
    expect(settings.answers.derived.full_name).toBe("Tên Trên Máy");

    const reset = await api("/api/profile/local/reset", { method: "POST", body: {} });
    expect(reset.status).toBe(200);
    expect(fs.existsSync(localFile)).toBe(false);
    const after = (await (await api("/api/overview")).json()) as { profile: { name: string; targetRole: string } };
    expect(after.profile.name).toBe("Nguyễn Văn A");
    expect(after.profile.targetRole).toBe("Kế toán");
  });

  it("returns persisted browser login success for the current engine in overview", async () => {
    await startHarness();
    const filePath = path.join(home, "browser-logins.json");
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        version: 2,
        browsers: {
          firefox: {
            platforms: {
              itviec: {
                platform: "itviec",
                platformLabel: "ITviec",
                loggedInAt: "2026-12-19T11:00:00.000Z",
                cookieNames: ["_ITViec_session"],
              },
            },
          },
          chrome: {
            platforms: {
              "123job": {
                platform: "123job",
                platformLabel: "123Job",
                loggedInAt: "2026-12-19T12:00:00.000Z",
                cookieNames: ["123job_auth"],
              },
            },
          },
          brave: { platforms: {} },
        },
      }),
    );
    const overview = (await (await api("/api/overview")).json()) as {
      browserLogins: Record<string, { platformLabel: string; loggedInAt: string }>;
    };
    expect(overview.browserLogins.itviec?.platformLabel).toBe("ITviec");
    expect(overview.browserLogins.itviec?.loggedInAt).toBe("2026-12-19T11:00:00.000Z");
    expect(overview.browserLogins["123job"]).toBeUndefined();
  });

  it("logs out a platform, clears its cookies and keeps other platform logins", async () => {
    const clearedHosts: string[][] = [];
    let closed = false;
    const launches: BrowserOpenOptions[] = [];
    const fakeBrowser = {
      clearCookiesForHosts: async (hosts: readonly string[]) => {
        clearedHosts.push([...hosts]);
        return 2;
      },
      close: async () => {
        closed = true;
      },
      context: {},
      goto: async () => ({ status: 200, url: "https://itviec.com/sign_in", title: "ITviec" }),
    } as unknown as BrowserSession;
    await startHarness({
      launchBrowser: async (options) => {
        launches.push(options);
        return fakeBrowser;
      },
    });
    const filePath = path.join(home, "browser-logins.json");
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        version: 2,
        browsers: {
          firefox: {
            platforms: {
              itviec: {
                platform: "itviec",
                platformLabel: "ITviec",
                loggedInAt: "2026-12-19T11:00:00.000Z",
                cookieNames: ["_ITViec_session"],
              },
              "123job": {
                platform: "123job",
                platformLabel: "123Job",
                loggedInAt: "2026-12-19T12:00:00.000Z",
                cookieNames: ["123job_auth"],
              },
            },
          },
          chrome: {
            platforms: {
              itviec: {
                platform: "itviec",
                platformLabel: "ITviec",
                loggedInAt: "2026-12-19T13:00:00.000Z",
                cookieNames: ["_ITViec_session"],
              },
            },
          },
          brave: { platforms: {} },
        },
      }),
    );

    const logout = await api("/api/browser/logout", { method: "POST", body: { platform: "itviec" } });
    expect(logout.status).toBe(200);
    const data = (await logout.json()) as {
      ok: boolean;
      platform: string;
      platformLabel: string;
      cookiesCleared: number;
      browserLogins: Record<string, unknown>;
      browser: unknown;
    };
    expect(data).toMatchObject({
      ok: true,
      platform: "itviec",
      platformLabel: "ITviec",
      cookiesCleared: 2,
      browser: null,
    });
    expect(clearedHosts).toEqual([["itviec.com"]]);
    expect(launches[0]).toMatchObject({ engine: "firefox", headless: true });
    expect(launches[0]?.profileDir.endsWith(`${path.sep}firefox-profile`)).toBe(true);
    expect(closed).toBe(true);
    expect(Object.keys(data.browserLogins)).toEqual(["123job"]);
    const file = JSON.parse(fs.readFileSync(filePath, "utf8"));
    expect(file.version).toBe(2);
    expect(Object.keys(file.browsers.firefox.platforms)).toEqual(["123job"]);
    expect(Object.keys(file.browsers.chrome.platforms)).toEqual(["itviec"]);

    const overview = (await (await api("/api/overview")).json()) as {
      browserLogins: Record<string, { platformLabel: string }>;
    };
    expect(overview.browserLogins.itviec).toBeUndefined();
    expect(overview.browserLogins["123job"]?.platformLabel).toBe("123Job");

    expect((await api("/api/browser/logout", { method: "POST", body: { platform: "missing" } })).status).toBe(400);
    expect((await api("/api/browser/logout", { method: "POST", body: {}, token: null })).status).toBe(401);
  });

  it("uses the configured chrome browser for manual logout and status views", async () => {
    const launches: BrowserOpenOptions[] = [];
    const fakeBrowser = {
      clearCookiesForHosts: async () => 1,
      close: async () => undefined,
      context: {},
      goto: async () => ({ status: 200, url: "https://itviec.com/sign_in", title: "ITviec" }),
    } as unknown as BrowserSession;
    await startHarness({
      env: {
        JOB_AGENT_BROWSER: "chrome",
        JOB_AGENT_BROWSER_EXECUTABLE_PATH: "/bin/true",
      },
      launchBrowser: async (options) => {
        launches.push(options);
        return fakeBrowser;
      },
    });
    const filePath = path.join(home, "browser-logins.json");
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        version: 2,
        browsers: {
          firefox: {
            platforms: {
              itviec: {
                platform: "itviec",
                platformLabel: "ITviec",
                loggedInAt: "2026-12-19T11:00:00.000Z",
                cookieNames: ["_ITViec_session"],
              },
            },
          },
          chrome: {
            platforms: {
              itviec: {
                platform: "itviec",
                platformLabel: "ITviec",
                loggedInAt: "2026-12-19T11:30:00.000Z",
                cookieNames: ["_ITViec_session"],
              },
              "123job": {
                platform: "123job",
                platformLabel: "123Job",
                loggedInAt: "2026-12-19T12:00:00.000Z",
                cookieNames: ["123job_auth"],
              },
            },
          },
          brave: { platforms: {} },
        },
      }),
    );

    const logout = await api("/api/browser/logout", { method: "POST", body: { platform: "itviec" } });
    expect(logout.status).toBe(200);
    const data = (await logout.json()) as { browserLogins: Record<string, { platformLabel: string }> };
    expect(launches[0]).toMatchObject({ engine: "chrome", headless: true });
    expect(launches[0]?.profileDir.endsWith(`${path.sep}chrome-profile`)).toBe(true);
    expect(launches[0]?.executablePath).toBe("/bin/true");
    expect(Object.keys(data.browserLogins)).toEqual(["123job"]);

    const file = JSON.parse(fs.readFileSync(filePath, "utf8"));
    expect(Object.keys(file.browsers.chrome.platforms)).toEqual(["123job"]);
    expect(Object.keys(file.browsers.firefox.platforms)).toEqual(["itviec"]);

    const overview = (await (await api("/api/overview")).json()) as {
      browserLogins: Record<string, { platformLabel: string }>;
    };
    expect(overview.browserLogins.itviec).toBeUndefined();
    expect(overview.browserLogins["123job"]?.platformLabel).toBe("123Job");
  });

  it("records manual browser logins under the configured engine", async () => {
    const page = {
      url: "https://itviec.com/sign_in",
      title: "ITviec",
      on: () => undefined,
    };
    const fakeBrowser = {
      engine: "chrome",
      goto: async () => page,
      context: {
        pages: () => [page],
        on: () => undefined,
        cookies: async () => [{ name: "_ITViec_session", domain: "itviec.com", value: "session" }],
      },
      close: async () => undefined,
    } as unknown as BrowserSession;
    await startHarness({
      env: {
        JOB_AGENT_BROWSER: "chrome",
        JOB_AGENT_BROWSER_EXECUTABLE_PATH: "/bin/true",
      },
      launchBrowser: async () => fakeBrowser,
    });

    const login = await api("/api/browser/login", { method: "POST", body: { platform: "itviec" } });
    expect(login.status).toBe(200);
    const data = (await login.json()) as {
      browser: { engine: string; platform: string; loginDetected?: boolean };
      login: { platformLabel: string; cookieNames: string[] } | null;
    };
    expect(data.browser).toMatchObject({ engine: "chrome", platform: "itviec", loginDetected: true });
    expect(data.login?.platformLabel).toBe("ITviec");
    expect(data.login?.cookieNames).toEqual(["_ITViec_session"]);

    const file = JSON.parse(fs.readFileSync(path.join(home, "browser-logins.json"), "utf8"));
    expect(file.version).toBe(2);
    expect(Object.keys(file.browsers.chrome.platforms)).toEqual(["itviec"]);
    expect(file.browsers.firefox.platforms).toEqual({});

    const overview = (await (await api("/api/overview")).json()) as {
      browserLogins: Record<string, { platformLabel: string }>;
    };
    expect(overview.browserLogins.itviec?.platformLabel).toBe("ITviec");

    await api("/api/browser/close", { method: "POST", body: {} });
  });

  it("uses the launched session engine for manual login state when config changes", async () => {
    const page = {
      url: "https://itviec.com/sign_in",
      title: "ITviec",
      on: () => undefined,
    };
    const fakeBrowser = {
      engine: "chrome",
      goto: async () => page,
      context: {
        pages: () => [page],
        on: () => undefined,
        cookies: async () => [{ name: "_ITViec_session", domain: "itviec.com", value: "session" }],
      },
      close: async () => undefined,
    } as unknown as BrowserSession;
    await startHarness({
      env: {
        JOB_AGENT_BROWSER: "firefox",
        JOB_AGENT_BROWSER_EXECUTABLE_PATH: "/bin/true",
      },
      launchBrowser: async () => fakeBrowser,
    });

    const login = await api("/api/browser/login", { method: "POST", body: { platform: "itviec" } });
    expect(login.status).toBe(200);
    const data = (await login.json()) as { browser: { engine: string }; login: { platformLabel: string } | null };
    expect(data.browser.engine).toBe("chrome");
    expect(data.login?.platformLabel).toBe("ITviec");

    const file = JSON.parse(fs.readFileSync(path.join(home, "browser-logins.json"), "utf8"));
    expect(Object.keys(file.browsers.chrome.platforms)).toEqual(["itviec"]);
    expect(file.browsers.firefox.platforms).toEqual({});

    const overview = (await (await api("/api/overview")).json()) as {
      browserLogins: Record<string, { platformLabel: string }>;
    };
    expect(overview.browserLogins).toEqual({});

    await api("/api/browser/close", { method: "POST", body: {} });
  });

  it("serves CV previews in Settings for the current CV and uploaded PDF files", async () => {
    await startHarness();
    const current = await api("/api/cv/preview");
    expect(current.status).toBe(200);
    expect(current.headers.get("content-type")).toBe("application/pdf");
    expect(current.headers.get("cache-control")).toBe("no-store");
    expect(Buffer.from(await current.arrayBuffer()).subarray(0, 4).toString("latin1")).toBe("%PDF");

    const missing = await api("/api/cv/preview?file=missing.pdf");
    expect(missing.status).toBe(404);
    const both = await api("/api/cv/preview?doc=doc-1&file=settings-preview.pdf");
    expect(both.status).toBe(400);
    expect((await api("/api/cv/preview", { token: null })).status).toBe(401);

    const upload = await api("/api/cv/prepare", {
      method: "POST",
      body: {
        fileName: "settings-preview.pdf",
        dataBase64: Buffer.from("%PDF-1.4\nsettings preview\n").toString("base64"),
      },
    });
    expect(upload.status).toBe(200);
    const uploadData = (await upload.json()) as { attachment: { path: string } };
    const uploadedName = path.basename(uploadData.attachment.path);
    const uploaded = await api(`/api/cv/preview?file=${encodeURIComponent(uploadedName)}`);
    expect(uploaded.status).toBe(200);
    expect(uploaded.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await uploaded.arrayBuffer()).subarray(0, 4).toString("latin1")).toBe("%PDF");
  });

  it("lists jobs, shows details, selects and skips through the API", async () => {
    await startHarness();
    const listingId = makeJob().listingId!;
    const jobsRes = await api("/api/jobs?limit=5&source=careerviet");
    expect(jobsRes.status).toBe(200);
    const jobs = (await jobsRes.json()) as { jobs: Array<{ id: string; title: string; adapter: { label: string } }> };
    expect(jobs.jobs).toHaveLength(1);
    expect(jobs.jobs[0]!.title).toBe("Nhân Viên Kế Toán");
    expect(jobs.jobs[0]!.adapter.label).toContain("CareerViet");

    const detail = await api(`/api/jobs/${listingId}`);
    expect(detail.status).toBe(200);
    const detailData = (await detail.json()) as { job: { id: string }; deterministic: { skillScore: number } };
    expect(detailData.job.id).toBe(listingId);
    expect(detailData.deterministic.skillScore).toBe(50);

    const select = await api("/api/queue/select", { method: "POST", body: { jobIds: [listingId] } });
    expect(select.status).toBe(200);
    const selectData = (await select.json()) as { selected: Array<{ ref: string }> };
    expect(selectData.selected).toHaveLength(1);

    const queue = (await (await api("/api/queue")).json()) as { counts: { pending: number }; applications: Array<{ id: string }> };
    expect(queue.counts.pending).toBe(1);
    expect(queue.applications[0]!.id).toBe(listingId);

    const skip = await api("/api/queue/skip", { method: "POST", body: { refs: [listingId] } });
    expect(skip.status).toBe(200);
    const skipData = (await skip.json()) as { outcomes: Array<{ outcome: string }> };
    expect(skipData.outcomes[0]!.outcome).toBe("skipped");
    const queueAfter = (await (await api("/api/queue")).json()) as { counts: { pending: number; skipped: number } };
    expect(queueAfter.counts.pending).toBe(0);
    expect(queueAfter.counts.skipped).toBe(1);
  });

  it("runs deterministic recommendations and stores match results", async () => {
    await startHarness();
    const response = await api("/api/recommend", {
      method: "POST",
      body: { mode: "deterministic", limit: 10, minScore: 0 },
    });
    expect(response.status).toBe(200);
    const data = (await response.json()) as { results: Array<{ bestScore: number; method: string }> };
    expect(data.results).toHaveLength(1);
    expect(data.results[0]!.method).toBe("deterministic");
    const jobs = (await (await api("/api/jobs")).json()) as { jobs: Array<{ match: { bestScore: number } | null }> };
    expect(jobs.jobs[0]!.match?.bestScore).toBe(data.results[0]!.bestScore);
  });

  it("ignores website LLM env and activates only the key entered in the UI", async () => {
    await startHarness({
      env: {
        LLM_API_KEY: "sk-website-env-key",
        LLM_BASE_URL: "https://website-llm.example/v1",
        LLM_MODEL: "website-model",
      },
    });
    const initialOverview = (await (await api("/api/overview")).json()) as {
      llm: { configured: boolean; baseUrl: string; model: string };
    };
    expect(initialOverview.llm.configured).toBe(false);
    expect(initialOverview.llm.baseUrl).toBe("https://api.openai.com/v1");
    expect(initialOverview.llm.model).toBe("gpt-4o-mini");
    const initialSettings = (await (await api("/api/settings")).json()) as {
      llm: { hasKey: boolean; baseUrl: string; model: string };
    };
    expect(initialSettings.llm.hasKey).toBe(false);
    expect(initialSettings.llm.baseUrl).toBe("https://api.openai.com/v1");
    expect(initialSettings.llm.model).toBe("gpt-4o-mini");

    const save = await api("/api/settings/llm-key", { method: "POST", body: { apiKey: "sk-user-entered-key" } });
    expect(save.status).toBe(200);
    expect(((await save.json()) as { hasKey: boolean }).hasKey).toBe(true);
    const afterOverview = (await (await api("/api/overview")).json()) as { llm: { configured: boolean } };
    expect(afterOverview.llm.configured).toBe(true);
    const afterSettings = (await (await api("/api/settings")).json()) as {
      llm: { hasKey: boolean; baseUrl: string };
    };
    expect(afterSettings.llm.hasKey).toBe(true);
    expect(afterSettings.llm.baseUrl).toBe("https://api.openai.com/v1");
  });

  it("lists providers and persists custom provider base URL and API format", async () => {
    await startHarness();
    const initial = (await (await api("/api/settings")).json()) as {
      llm: {
        provider: string;
        apiFormat: string;
        providers: Array<{ id: string; label: string; baseUrl: string; apiFormat: string; defaultModel: string }>;
        apiFormats: Array<{ id: string; label: string }>;
      };
    };
    expect(initial.llm.provider).toBe("openai");
    expect(initial.llm.apiFormat).toBe("openai");
    expect(initial.llm.providers.map((item) => item.id)).toEqual(["openai", "anthropic", "google", "custom"]);
    expect(initial.llm.providers.find((item) => item.id === "anthropic")?.apiFormat).toBe("anthropic");
    expect(initial.llm.providers.find((item) => item.id === "google")?.baseUrl).toContain("generativelanguage.googleapis.com");
    expect(initial.llm.apiFormats).toEqual([
      { id: "openai", label: "OpenAI Compatible", defaultModel: "gpt-4o-mini" },
      { id: "anthropic", label: "Anthropic Compatible", defaultModel: "claude-sonnet-4-5" },
    ]);

    const anthropicRes = await api("/api/settings/config", {
      method: "POST",
      body: { llmProvider: "anthropic", llmModel: "claude-sonnet-4-5" },
    });
    expect(anthropicRes.status).toBe(200);
    const anthropicData = (await anthropicRes.json()) as {
      settings: { llm: { provider: string; apiFormat: string; baseUrl: string } };
    };
    expect(anthropicData.settings.llm.provider).toBe("anthropic");
    expect(anthropicData.settings.llm.apiFormat).toBe("anthropic");
    expect(anthropicData.settings.llm.baseUrl).toBe("https://api.anthropic.com");

    const invalidCustom = await api("/api/settings/config", {
      method: "POST",
      body: { llmProvider: "custom", llmBaseUrl: "", llmApiFormat: "anthropic" },
    });
    expect(invalidCustom.status).toBe(400);
    const afterInvalid = (await (await api("/api/settings")).json()) as {
      llm: { provider: string; baseUrl: string };
    };
    expect(afterInvalid.llm.provider).toBe("anthropic");
    expect(afterInvalid.llm.baseUrl).toBe("https://api.anthropic.com");

    const customRes = await api("/api/settings/config", {
      method: "POST",
      body: { llmProvider: "custom", llmBaseUrl: "https://proxy.example/anthropic", llmApiFormat: "anthropic" },
    });
    expect(customRes.status).toBe(200);
    const customData = (await customRes.json()) as {
      settings: { llm: { provider: string; apiFormat: string; baseUrl: string } };
    };
    expect(customData.settings.llm).toMatchObject({
      provider: "custom",
      apiFormat: "anthropic",
      baseUrl: "https://proxy.example/anthropic",
    });
    const overview = (await (await api("/api/overview")).json()) as {
      llm: { provider: string; apiFormat: string; baseUrl: string };
    };
    expect(overview.llm).toMatchObject({
      provider: "custom",
      apiFormat: "anthropic",
      baseUrl: "https://proxy.example/anthropic",
    });
  });

  it("persists config, encrypted LLM key, answers, secrets and uploaded CV", async () => {
    await startHarness();
    const configRes = await api("/api/settings/config", {
      method: "POST",
      body: {
        siteUrl: "https://jobs.example.test",
        syncTtlMinutes: 30,
        maxApplicationsPerHour: 9,
        maxApplicationsPerDay: 30,
        maxFormSteps: 60,
        delayBetweenJobsMs: 500,
        dryRun: true,
        autoSubmit: false,
        llmModel: "ui-model",
      },
    });
    expect(configRes.status).toBe(200);
    const configData = (await configRes.json()) as {
      settings: {
        site: { siteUrl: string; fileSiteUrl: string; syncTtlMinutes: number };
        limits: { maxApplicationsPerHour: number; dryRun: boolean };
        llm: { model: string };
      };
    };
    expect(configData.settings.site.siteUrl).toBe("http://127.0.0.1:1");
    expect(configData.settings.site.fileSiteUrl).toBe("https://jobs.example.test");
    expect(configData.settings.site.syncTtlMinutes).toBe(30);
    expect(configData.settings.limits.maxApplicationsPerHour).toBe(9);
    expect(configData.settings.limits.dryRun).toBe(true);
    expect(configData.settings.llm.model).toBe("ui-model");
    const stored = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
    expect(stored.siteUrl).toBe("https://jobs.example.test");
    expect(stored.syncTtlMinutes).toBe(30);
    expect(stored.maxApplicationsPerHour).toBe(9);
    expect(stored.dryRun).toBe(true);
    expect(stored.llm.model).toBe("ui-model");
    const invalidTtl = await api("/api/settings/config", {
      method: "POST",
      body: { syncTtlMinutes: 5000 },
    });
    expect(invalidTtl.status).toBe(400);

    for (const badSiteUrl of ["ftp://x.example", "javascript:alert(1)", "not a url"]) {
      const invalidSite = await api("/api/settings/config", {
        method: "POST",
        body: { siteUrl: badSiteUrl },
      });
      expect(invalidSite.status).toBe(400);
    }
    const afterInvalidSite = await api("/api/settings");
    expect(afterInvalidSite.status).toBe(200);
    const afterInvalidSiteData = (await afterInvalidSite.json()) as {
      site: { fileSiteUrl: string };
    };
    expect(afterInvalidSiteData.site.fileSiteUrl).toBe("https://jobs.example.test");
    const storedAfterInvalid = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
    expect(storedAfterInvalid.siteUrl).toBe("https://jobs.example.test");

    const clearSite = await api("/api/settings/config", {
      method: "POST",
      body: { siteUrl: "" },
    });
    expect(clearSite.status).toBe(200);
    const clearedData = (await clearSite.json()) as {
      settings: { site: { fileSiteUrl: string; siteUrl: string } };
    };
    expect(clearedData.settings.site.fileSiteUrl).toBe("");
    expect(clearedData.settings.site.siteUrl).toBe("http://127.0.0.1:1");
    const storedAfterClear = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
    expect("siteUrl" in storedAfterClear).toBe(false);

    const keyRes = await api("/api/settings/llm-key", { method: "POST", body: { apiKey: "sk-ui-secret-12345" } });
    expect(keyRes.status).toBe(200);
    expect(((await keyRes.json()) as { hasKey: boolean }).hasKey).toBe(true);
    expect(fs.readFileSync(path.join(home, "secrets.json"), "utf8")).not.toContain("sk-ui-secret-12345");
    const overview = (await (await api("/api/overview")).json()) as { llm: { configured: boolean } };
    expect(overview.llm.configured).toBe(true);
    const keyClear = await api("/api/settings/llm-key", { method: "POST", body: { apiKey: "" } });
    expect(((await keyClear.json()) as { hasKey: boolean }).hasKey).toBe(false);

    const answerRes = await api("/api/answers", {
      method: "POST",
      body: { action: "set", key: "expected_salary", value: "25 triệu" },
    });
    expect(answerRes.status).toBe(200);
    const answerData = (await answerRes.json()) as { settings: { answers: { saved: Record<string, string> } } };
    expect(answerData.settings.answers.saved.expected_salary).toBe("25 triệu");

    const secretRes = await api("/api/secrets", {
      method: "POST",
      body: { action: "set", name: "portal_token", value: "super-secret-value" },
    });
    expect(secretRes.status).toBe(200);
    expect(fs.readFileSync(path.join(home, "secrets.json"), "utf8")).not.toContain("super-secret-value");
    const unsetSecret = await api("/api/secrets", { method: "POST", body: { action: "unset", name: "portal_token" } });
    expect(((await unsetSecret.json()) as { names: string[] }).names).not.toContain("portal_token");

    const pdf = Buffer.from("%PDF-1.4\nfake cv\n").toString("base64");
    const cvRes = await api("/api/cv/prepare", {
      method: "POST",
      body: { fileName: "my-test-cv.pdf", dataBase64: pdf },
    });
    expect(cvRes.status).toBe(200);
    const cvData = (await cvRes.json()) as { attachment: { kind: string; label: string; path: string }; files: Array<{ name: string }> };
    expect(cvData.attachment.kind).toBe("custom");
    expect(cvData.attachment.label).toBe("my-test-cv.pdf");
    expect(fs.existsSync(cvData.attachment.path)).toBe(true);
    expect(cvData.files.some((file) => file.name === path.basename(cvData.attachment.path))).toBe(true);

    const badCv = await api("/api/cv/prepare", {
      method: "POST",
      body: { fileName: "not-pdf.pdf", dataBase64: Buffer.from("hello").toString("base64") },
    });
    expect(badCv.status).toBe(400);
  });

  it("cancels an active run and returns an untouched record to Pending", async () => {
    const job = makeJob();
    const abortableDeps: ApplicationRunDeps = {
      ...fakeRunnerDeps(),
      applyJobFn: async (_deps, input) => {
        const aborted = new Promise<never>((_resolve, reject) => {
          if (input.signal?.aborted) {
            reject(new CancelledError());
            return;
          }
          input.signal?.addEventListener("abort", () => reject(new CancelledError()), { once: true });
        });
        return await aborted;
      },
    };
    await startHarness({ jobs: [job], runnerDeps: abortableDeps });
    await api("/api/settings/llm-key", { method: "POST", body: { apiKey: "sk-cancel-test-12345" } });
    await api("/api/queue/select", { method: "POST", body: { jobIds: [job.id] } });
    const start = await api("/api/apply/start", {
      method: "POST",
      body: { all: true, dryRun: false, autoSubmit: false },
    });
    expect(start.status).toBe(202);
    const runId = ((await start.json()) as { run: { id: string } }).run.id;
    const cancel = await api(`/api/apply/${runId}/cancel`, { method: "POST", body: {} });
    expect(cancel.status).toBe(200);
    const cancelled = await waitForRun((run) => run.id === runId && run.status === "cancelled");
    expect(cancelled.exitCode).toBe(130);
    const queue = (await (await api("/api/queue")).json()) as {
      applications: Array<{ id: string; status: string; submitAttemptedAt?: string }>;
    };
    expect(queue.applications[0]!.status).toBe("pending");
    expect(queue.applications[0]!.submitAttemptedAt).toBeUndefined();
  });

  it("starts an apply run, requires explicit confirmation, records proof and supports decline/requeue", async () => {
    const jobs = [
      makeJob(),
      makeJob({
        id: "44444444-4444-4444-8444-444444444444",
        listingId: "44444444-4444-4444-8444-444444444444",
        jobId: "55555555-5555-4555-8555-555555555555",
        title: "Backend Intern",
        url: "https://careerviet.vn/vi/tim-viec-lam/backend-intern.4444.html",
      }),
    ];
    await startHarness({ jobs });
    await api("/api/settings/llm-key", { method: "POST", body: { apiKey: "sk-run-test-12345" } });
    await api("/api/queue/select", { method: "POST", body: { jobIds: [jobs[0]!.id] } });

    const start = await api("/api/apply/start", {
      method: "POST",
      body: { all: true, dryRun: false, autoSubmit: false },
    });
    expect(start.status).toBe(202);
    const startedRun = ((await start.json()) as { run: { id: string } }).run;

    const pending = await waitForRun((run) => run.status === "awaiting_confirmation" && Boolean(run.pendingConfirm));
    expect(pending.status).toBe("awaiting_confirmation");
    expect(pending.pendingConfirm!.title).toBe("Nhân Viên Kế Toán");
    expect(pending.pendingConfirm!.cv).toMatchObject({
      label: "cv-v1.pdf",
      kind: "cv_text_render",
      url: "/api/apply/current/cv",
    });
    const cvPreview = await api("/api/apply/current/cv");
    expect(cvPreview.status).toBe(200);
    expect(cvPreview.headers.get("content-type")).toBe("application/pdf");
    expect(cvPreview.headers.get("cache-control")).toBe("no-store");
    expect(cvPreview.headers.get("content-disposition")).toContain("inline");
    const cvBytes = Buffer.from(await cvPreview.arrayBuffer());
    expect(cvBytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect((await api("/api/apply/current/cv", { token: null })).status).toBe(401);

    const conflict = await api("/api/apply/start", { method: "POST", body: { all: true, dryRun: false, autoSubmit: false } });
    expect(conflict.status).toBe(400);

    const queueDuring = (await (await api("/api/queue")).json()) as { applications: Array<{ status: string }> };
    expect(queueDuring.applications[0]!.status).toBe("processing");

    const confirm = await api(`/api/apply/${startedRun.id}/confirm`, {
      method: "POST",
      body: { confirmId: pending.pendingConfirm!.confirmId, approved: true },
    });
    expect(confirm.status).toBe(200);
    const finished = await waitForRun((run) => run.status === "completed");
    expect(finished.exitCode).toBe(0);
    const queueAfter = (await (await api("/api/queue")).json()) as {
      applications: Array<{ id: string; status: string; confirmation?: { verdict: string; screenshotPath: string } }>;
    };
    expect(queueAfter.applications[0]!.status).toBe("applied");
    expect(queueAfter.applications[0]!.confirmation?.verdict).toBe("submitted");

    const proof = await api(`/api/proofs/${encodeURIComponent(queueAfter.applications[0]!.id)}`);
    expect(proof.status).toBe(200);
    expect(proof.headers.get("content-type")).toContain("image/png");

    // Second job: decline submission -> Requires Action, no submit recorded.
    await api("/api/queue/select", { method: "POST", body: { jobIds: [jobs[1]!.id] } });
    const secondStart = await api("/api/apply/start", {
      method: "POST",
      body: { refs: [jobs[1]!.id], dryRun: false, autoSubmit: false },
    });
    expect(secondStart.status).toBe(202);
    const secondRun = ((await secondStart.json()) as { run: { id: string } }).run;
    const secondPending = await waitForRun(
      (run) => run.id === secondRun.id && run.status === "awaiting_confirmation" && Boolean(run.pendingConfirm),
    );
    const reject = await api(`/api/apply/${secondRun.id}/confirm`, {
      method: "POST",
      body: { confirmId: secondPending.pendingConfirm!.confirmId, approved: false },
    });
    expect(reject.status).toBe(200);
    await waitForRun((run) => run.id === secondRun.id && run.status === "completed");
    const queueFinal = (await (await api("/api/queue")).json()) as {
      applications: Array<{ id: string; status: string; reason?: string; submitAttemptedAt?: string }>;
    };
    const second = queueFinal.applications.find((item) => item.id === jobs[1]!.id)!;
    expect(second.status).toBe("requires_action");
    expect(second.reason).toBe("submit_declined");
    expect(second.submitAttemptedAt).toBeUndefined();
    expect(gateway.jobs).toHaveLength(2);
  });

  it("starts website login and completes the callback without an API token", async () => {
    const site = await openMockWebsite();
    const server = await startHarness({ env: { JOB_AGENT_SITE_URL: site.baseUrl } });
    const base = server.url.split("/?")[0];
    const startRes = await api("/api/account/login/start", { method: "POST", body: {} });
    expect(startRes.status).toBe(200);
    const startData = (await startRes.json()) as { authorizeUrl: string };
    const authorize = new URL(startData.authorizeUrl);
    expect(authorize.pathname).toBe("/job-agent/connect");
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      `http://127.0.0.1:${server.port}/api/account/callback`,
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const state = authorize.searchParams.get("state")!;
    const challenge = authorize.searchParams.get("code_challenge")!;
    expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(server.app.pendingLogins.has(state)).toBe(true);
    site.state.expectedChallenge = challenge;

    const callback = await fetch(
      `${base}/api/account/callback?code=${encodeURIComponent(site.state.expectedCode)}&state=${encodeURIComponent(state)}`,
      { redirect: "manual" },
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(`/?token=${TOKEN}&account=connected`);
    expect(server.app.pendingLogins.has(state)).toBe(false);
    expect(site.state.tokenRequests).toHaveLength(1);
    expect(site.state.tokenRequests[0]).toMatchObject({ code: site.state.expectedCode });
    expect(typeof site.state.tokenRequests[0]!.code_verifier).toBe("string");
    expect(server.app.context().secrets.get(SITE_TOKEN_SECRET)).toBe(site.state.token);
    expect(server.app.context().redactor(site.state.token)).not.toContain(site.state.token);
    const snapshot = readSnapshot(server.app.context().config.syncDir);
    expect(snapshot?.account).toEqual(ACCOUNT);
    expect(snapshot?.jobs).toHaveLength(1);

    const accountRes = await api("/api/account");
    expect(accountRes.status).toBe(200);
    const accountData = (await accountRes.json()) as Record<string, unknown>;
    expect(accountData).toMatchObject({ hasToken: true, account: ACCOUNT });
    expect("token" in accountData).toBe(false);
    expect(JSON.stringify(accountData)).not.toContain(site.state.token);

    const postCallback = await api("/api/account/callback", { method: "POST", token: null, body: {} });
    expect(postCallback.status).toBe(401);
  });

  it("validates callback state, handles access_denied and caps pending logins", async () => {
    const site = await openMockWebsite();
    await startHarness({ env: { JOB_AGENT_SITE_URL: site.baseUrl } });
    const base = started!.url.split("/?")[0];

    const invalid = await fetch(`${base}/api/account/callback?code=x&state=unknown`, { redirect: "manual" });
    expect(invalid.status).toBe(302);
    const invalidLocation = invalid.headers.get("location")!;
    expect(invalidLocation).not.toContain(site.state.token);
    const invalidUrl = new URL(invalidLocation, base);
    expect(invalidUrl.searchParams.get("account")).toBe("error");
    expect(invalidUrl.searchParams.get("message")).toBeTruthy();

    const denied = await beginWebsiteLogin(site);
    const deniedRes = await fetch(
      `${base}/api/account/callback?error=access_denied&state=${encodeURIComponent(denied.state)}`,
      { redirect: "manual" },
    );
    expect(deniedRes.status).toBe(302);
    expect(deniedRes.headers.get("location")).toBe("/?account=denied");

    const missingCode = await beginWebsiteLogin(site);
    const missingRes = await fetch(
      `${base}/api/account/callback?state=${encodeURIComponent(missingCode.state)}`,
      { redirect: "manual" },
    );
    expect(missingRes.status).toBe(302);
    expect(new URL(missingRes.headers.get("location")!, base).searchParams.get("account")).toBe("error");

    const expired = await beginWebsiteLogin(site);
    const expiredPending = started!.app.pendingLogins.get(expired.state)!;
    expiredPending.createdAt = Date.now() - 11 * 60_000;
    const expiredRes = await fetch(
      `${base}/api/account/callback?code=${encodeURIComponent(site.state.expectedCode)}&state=${encodeURIComponent(expired.state)}`,
      { redirect: "manual" },
    );
    expect(expiredRes.status).toBe(302);
    expect(new URL(expiredRes.headers.get("location")!, base).searchParams.get("account")).toBe("error");
    expect(started!.app.context().secrets.get(SITE_TOKEN_SECRET)).toBeNull();

    const states: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      states.push((await beginWebsiteLogin(site)).state);
    }
    expect(started!.app.pendingLogins.size).toBe(5);
    expect(started!.app.pendingLogins.has(states[0]!)).toBe(false);
    expect(started!.app.pendingLogins.has(states[5]!)).toBe(true);
  });

  it("keeps the stored token and reports sync=failed when the initial sync fails", async () => {
    const site = await openMockWebsite();
    site.state.failSync = true;
    const server = await startHarness({ env: { JOB_AGENT_SITE_URL: site.baseUrl } });
    const location = await completeWebsiteLogin(site);
    expect(location).toBe(`/?token=${TOKEN}&account=connected&sync=failed`);
    expect(server.app.context().secrets.get(SITE_TOKEN_SECRET)).toBe(site.state.token);
    expect(readSnapshot(server.app.context().config.syncDir)).toBeNull();

    site.state.failSync = false;
    site.state.syncedAt = new Date(Date.now() + 1000).toISOString();
    const syncRes = await api("/api/account/sync", { method: "POST", body: {} });
    expect(syncRes.status).toBe(200);
    const summary = (await syncRes.json()) as {
      syncedAt: string;
      account: typeof ACCOUNT;
      jobCount: number;
      warnings: string[];
    };
    expect(summary).toMatchObject({
      syncedAt: site.state.syncedAt,
      account: ACCOUNT,
      jobCount: 1,
      warnings: [],
    });
    expect(readSnapshot(server.app.context().config.syncDir)?.syncedAt).toBe(site.state.syncedAt);
  });

  it("syncs the snapshot on demand and logs out clearing token and cache", async () => {
    const site = await openMockWebsite();
    const server = await startHarness({ env: { JOB_AGENT_SITE_URL: site.baseUrl } });
    expect(await completeWebsiteLogin(site)).toBe(`/?token=${TOKEN}&account=connected`);
    const syncDir = server.app.context().config.syncDir;

    site.state.syncedAt = new Date(Date.now() + 1000).toISOString();
    site.state.jobs = [makeJob({ id: "job-ui-1" }), makeJob({ id: "job-ui-2" })];
    const syncRes = await api("/api/account/sync", { method: "POST", body: {} });
    expect(syncRes.status).toBe(200);
    const summary = (await syncRes.json()) as { syncedAt: string; jobCount: number };
    expect(summary.syncedAt).toBe(site.state.syncedAt);
    expect(summary.jobCount).toBe(2);
    const snapshot = readSnapshot(syncDir);
    expect(snapshot?.syncedAt).toBe(site.state.syncedAt);
    expect(snapshot?.jobs.map((job) => job.id)).toEqual(["job-ui-1", "job-ui-2"]);

    const logout = await api("/api/account/logout", { method: "POST", body: {} });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    expect(site.state.revokedTokens).toEqual([`Bearer ${site.state.token}`]);
    expect(server.app.context().secrets.get(SITE_TOKEN_SECRET)).toBeNull();
    expect(fs.existsSync(server.app.context().config.syncDir)).toBe(false);
    const status = await api("/api/account");
    expect(status.status).toBe(200);
    const statusData = (await status.json()) as { hasToken: boolean };
    expect(statusData.hasToken).toBe(false);
  });

  it("refreshes a stale account on overview without failing the overview", async () => {
    const site = await openMockWebsite();
    const server = await startHarness({ env: { JOB_AGENT_SITE_URL: site.baseUrl } });
    expect(await completeWebsiteLogin(site)).toBe(`/?token=${TOKEN}&account=connected`);
    const ctx = server.app.context();
    const snapshot = readSnapshot(ctx.config.syncDir)!;
    writeSnapshot(ctx.config.syncDir, { ...snapshot, syncedAt: "2020-01-01T00:00:00.000Z" });

    site.state.failSync = true;
    const warned = await api("/api/overview");
    expect(warned.status).toBe(200);
    const warnedData = (await warned.json()) as {
      account: { account: typeof ACCOUNT; stale: boolean; syncWarning?: string; error: string | null };
    };
    expect(warnedData.account.account).toEqual(ACCOUNT);
    expect(warnedData.account.stale).toBe(true);
    expect(warnedData.account.syncWarning).toContain("dữ liệu đồng bộ cũ");
    expect(warnedData.account.error).toBeNull();

    site.state.failSync = false;
    site.state.syncedAt = new Date().toISOString();
    const refreshed = await api("/api/overview");
    expect(refreshed.status).toBe(200);
    const refreshedData = (await refreshed.json()) as {
      account: { stale: boolean; syncedAt: string; syncWarning?: string };
    };
    expect(refreshedData.account.stale).toBe(false);
    expect(refreshedData.account.syncedAt).toBe(site.state.syncedAt);
    expect(refreshedData.account.syncWarning).toBeUndefined();
    expect(readSnapshot(ctx.config.syncDir)?.syncedAt).toBe(site.state.syncedAt);

    fs.rmSync(ctx.config.syncDir, { recursive: true, force: true });
    site.state.failSync = true;
    const failed = await api("/api/overview");
    expect(failed.status).toBe(200);
    const failedData = (await failed.json()) as { account: { hasToken: boolean; error: string | null } };
    expect(failedData.account.hasToken).toBe(true);
    expect(failedData.account.error).toContain("Website trả lỗi 500");
  });

  it("returns browser settings and persists Chrome/Brave choice with executable validation", async () => {
    const dir = makeTempDir();
    const chromePath = path.join(dir, "chrome");
    fs.writeFileSync(chromePath, "#!/bin/sh\n");
    fs.chmodSync(chromePath, 0o755);
    const resolveBrowser = (engine: "firefox" | "chrome" | "brave", options?: { configuredPath?: string | null }) => {
      if (engine === "firefox") return { engine, path: "/playwright/firefox", source: "playwright" as const };
      if (options?.configuredPath === chromePath || (!options?.configuredPath && engine === "chrome")) {
        return { engine, path: chromePath, source: options?.configuredPath ? ("manual" as const) : ("auto" as const) };
      }
      return { engine, path: null, source: null };
    };
    await startHarness({ resolveBrowser });
    const initial = (await (await api("/api/settings")).json()) as {
      browser: {
        engine: string; configuredPath: string; resolvedPath: string | null; available: boolean;
        profileDir: string;
        detected: Record<string, { available: boolean; path: string | null }>;
      };
    };
    expect(initial.browser.engine).toBe("firefox");
    expect(initial.browser.profileDir).toBe(path.join(home, "firefox-profile"));
    expect(initial.browser.detected.chrome!.available).toBe(true);
    expect(initial.browser.detected.brave!.available).toBe(false);

    const saved = await api("/api/settings/config", {
      method: "POST",
      body: { browserEngine: "chrome", browserExecutablePath: "" },
    });
    expect(saved.status).toBe(200);
    const savedData = (await saved.json()) as {
      settings: { browser: { engine: string; resolvedPath: string; available: boolean; profileDir: string } };
    };
    expect(savedData.settings.browser).toMatchObject({
      engine: "chrome",
      resolvedPath: chromePath,
      available: true,
      profileDir: path.join(home, "chrome-profile"),
    });
    expect(JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8")).browser).toEqual({ engine: "chrome" });

    const badPath = await api("/api/settings/config", {
      method: "POST",
      body: { browserEngine: "brave", browserExecutablePath: path.join(dir, "missing-brave") },
    });
    expect(badPath.status).toBe(400);
    const stillChrome = (await (await api("/api/settings")).json()) as { browser: { engine: string } };
    expect(stillChrome.browser.engine).toBe("chrome");

    const missingBrave = await api("/api/settings/config", {
      method: "POST",
      body: { browserEngine: "brave", browserExecutablePath: "" },
    });
    expect(missingBrave.status).toBe(400);

    const invalidEngine = await api("/api/settings/config", {
      method: "POST",
      body: { browserEngine: "safari" },
    });
    expect(invalidEngine.status).toBe(400);
  });

  it("preserves the Chrome executable path when switching to Firefox", async () => {
    const dir = makeTempDir();
    const chromePath = path.join(dir, "chrome");
    fs.writeFileSync(chromePath, "#!/bin/sh\n");
    fs.chmodSync(chromePath, 0o755);
    await startHarness({
      config: { browser: { engine: "chrome", executablePath: chromePath } },
      resolveBrowser: (engine, options) => {
        if (engine === "firefox") return { engine, path: "/playwright/firefox", source: "playwright" as const };
        if (options?.configuredPath === chromePath) {
          return { engine, path: chromePath, source: "manual" as const };
        }
        return { engine, path: null, source: null };
      },
    });

    const response = await api("/api/settings/config", {
      method: "POST",
      body: { browserEngine: "firefox" },
    });
    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      settings: { browser: { engine: string; configuredPath: string; resolvedPath: string | null } };
    };
    expect(data.settings.browser).toMatchObject({
      engine: "firefox",
      configuredPath: chromePath,
      resolvedPath: "/playwright/firefox",
    });
    const written = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8")) as {
      browser: { engine: string; executablePath?: string };
    };
    expect(written.browser).toEqual({ engine: "firefox", executablePath: chromePath });
  });

  it("blocks changing browser while the manual browser is open", async () => {
    const dir = makeTempDir();
    const chromePath = path.join(dir, "chrome");
    fs.writeFileSync(chromePath, "#!/bin/sh\n");
    fs.chmodSync(chromePath, 0o755);
    const fakePage = {
      on: () => undefined,
      reload: async () => undefined,
      url: () => "https://itviec.com",
      title: async () => "ITviec",
    };
    const fakeContext = {
      pages: () => [],
      on: () => undefined,
      cookies: async () => [],
    };
    const fakeBrowser = {
      engine: "firefox",
      context: fakeContext,
      page: fakePage,
      goto: async () => ({ status: 200, url: "https://itviec.com", title: "ITviec" }),
      close: async () => undefined,
      clearCookiesForHosts: async () => 0,
    };
    await startHarness({
      launchBrowser: async () => fakeBrowser as never,
      resolveBrowser: (engine) =>
        engine === "firefox"
          ? { engine, path: "/playwright/firefox", source: "playwright" }
          : { engine, path: chromePath, source: "auto" },
    });
    const login = await api("/api/browser/login", { method: "POST", body: { platform: "itviec" } });
    expect(login.status).toBe(200);
    const blocked = await api("/api/settings/config", {
      method: "POST",
      body: { browserEngine: "chrome" },
    });
    expect(blocked.status).toBe(400);
    expect(((await (await api("/api/settings")).json()) as { browser: { engine: string } }).browser.engine).toBe("firefox");
    const closed = await api("/api/browser/close", { method: "POST", body: {} });
    expect(closed.status).toBe(200);
  });
});
