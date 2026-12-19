import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FirefoxBrowser } from "../src/browser/session";
import { ensureHomeDirs, loadConfig, writeConfigFile } from "../src/config";
import { createRedactor, SecretStore } from "../src/store/secrets";
import { StateStore } from "../src/store/state-store";
import type { ApplicationRunDeps } from "../src/engine/application-runner";
import { CancelledError } from "../src/errors";
import type { PlatformGateway } from "../src/integration/gateway";
import { startUiServer, type StartedUiServer, type UiRunSnapshot } from "../src/ui/server";
import type { CandidateProfile, JobPosting, JobQuery } from "../src/types";
import { makeJob, makeProfile, makeTempDir } from "./helpers";

class FakeGateway implements PlatformGateway {
  constructor(
    public jobs: JobPosting[],
    public profile: CandidateProfile,
  ) {}

  async listJobs(query: JobQuery = {}): Promise<JobPosting[]> {
    return this.jobs
      .filter((job) => !query.source || job.source === query.source)
      .filter((job) => !query.query || `${job.title} ${job.company}`.toLowerCase().includes(query.query.toLowerCase()))
      .slice(0, query.limit ?? 30);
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

function fakeRunnerDeps(): ApplicationRunDeps {
  return {
    openBrowser: async () => ({ close: async () => undefined }) as unknown as FirefoxBrowser,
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

  afterEach(async () => {
    if (started) await started.close();
    started = null;
  });

  async function startHarness(
    options: {
      jobs?: JobPosting[];
      profile?: CandidateProfile;
      runnerDeps?: ApplicationRunDeps;
      env?: NodeJS.ProcessEnv;
    } = {},
  ) {
    home = makeTempDir();
    writeConfigFile(home, {});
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
    expect(data.app.version).toBe("1.2.0");
    expect(data.account.hasToken).toBe(false);
    expect(data.account.account).toBeNull();
    expect(data.account.siteUrl).toBe("http://127.0.0.1:1");
    expect(data.llm.configured).toBe(false);
    expect(data.profile.name).toBe("Nguyễn Văn A");
    expect(data.platforms.length).toBeGreaterThan(10);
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
});
