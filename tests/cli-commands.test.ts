import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ensureHomeDirs, loadConfig } from "../src/config";
import { ConfigError, NotFoundError } from "../src/errors";
import { applyCommand } from "../src/commands/apply";
import { createRedactor, SecretStore } from "../src/store/secrets";
import { StateStore } from "../src/store/state-store";
import type { PlatformGateway } from "../src/integration/gateway";
import { SITE_TOKEN_SECRET } from "../src/integration/website-sync";
import { writeSnapshot } from "../src/integration/sync-store";
import type { CandidateProfile, JobPosting, JobQuery } from "../src/types";
import type { CliContext } from "../src/commands/common";
import {
  answersCommand,
  cvPrepareCommand,
  doctorCommand,
  jobsListCommand,
  jobsShowCommand,
  platformsCommand,
  profileShowCommand,
  secretsCommand,
} from "../src/commands/inspect";
import {
  queueCommand,
  recommendCommand,
  selectCommand,
  skipCommand,
  statusCommand,
} from "../src/commands/workflow";
import { main } from "../src/cli";
import { makeJob, makeProfile, makeTempDir } from "./helpers";

class FakeGateway implements PlatformGateway {
  jobs: JobPosting[];
  profile: CandidateProfile;
  closed = false;

  constructor(jobs: JobPosting[], profile: CandidateProfile = makeProfile()) {
    this.jobs = jobs;
    this.profile = profile;
  }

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

function makeContext(
  gateway: PlatformGateway,
  options: { json?: boolean; env?: NodeJS.ProcessEnv } = {},
) {
  const home = makeTempDir();
  const config = loadConfig({
    homeDir: home,
    env: options.env ?? {},
    skipEnvFile: true,
  });
  ensureHomeDirs(config);
  const store = new StateStore(config.statePath);
  const secrets = new SecretStore(config.secretsPath, config.secretKeyPath);
  const outLines: string[] = [];
  const infoLines: string[] = [];
  const ctx: CliContext = {
    config,
    store,
    secrets,
    redactor: createRedactor(),
    gateway,
    json: Boolean(options.json),
    out: (line) => outLines.push(line),
    info: (line) => infoLines.push(line),
    close: async () => {
      await gateway.close();
    },
  };
  return { ctx, outLines, infoLines, home };
}

describe("inspection commands", () => {
  it("lists and shows jobs with deterministic match", async () => {
    const job = makeJob({ jdRequirements: "Yêu cầu:\n- JavaScript\n- React", jdDescription: null, description: null });
    const gateway = new FakeGateway([job]);
    const { ctx, outLines } = makeContext(gateway);
    expect(await jobsListCommand(ctx, { limit: "5", source: "careerviet" })).toBe(0);
    expect(outLines.join("\n")).toContain("Nhân Viên Kế Toán");
    expect(outLines.join("\n")).toContain("LISTING ID");

    outLines.length = 0;
    expect(await jobsShowCommand(ctx, [job.listingId!])).toBe(0);
    const shown = outLines.join("\n");
    expect(shown).toContain("Deterministic skill match: 50%");
    expect(shown).toContain("Missing required: React");
    await expect(jobsShowCommand(ctx, ["00000000-0000-4000-8000-000000000000"])).rejects.toBeInstanceOf(NotFoundError);
  });

  it("shows profile summary and prepares CV from an override file", async () => {
    const gateway = new FakeGateway([makeJob()]);
    const { ctx, outLines, home } = makeContext(gateway);
    expect(await profileShowCommand(ctx)).toBe(0);
    const output = outLines.join("\n");
    expect(output).toContain("Nguyễn Văn A");
    expect(output).toContain("Confirmed skills (2/3)");
    expect(output).toContain("JavaScript, Docker");

    const custom = path.join(home, "custom-cv.pdf");
    fs.writeFileSync(custom, "%PDF-1.4 custom");
    outLines.length = 0;
    expect(await cvPrepareCommand(ctx, { file: custom })).toBe(0);
    expect(outLines.join("\n")).toContain("kind=custom");
    expect(outLines.join("\n")).toContain("CV prepared:");
  });

  it("allows managing answers and encrypted secrets", async () => {
    const { ctx, outLines } = makeContext(new FakeGateway([makeJob()]));
    await answersCommand(ctx, ["set", "expected_salary", "20", "triệu"]);
    await answersCommand(ctx, ["set", "notice_period", "1 tháng"]);
    outLines.length = 0;
    await answersCommand(ctx, ["list"]);
    expect(outLines.join("\n")).toContain("expected_salary: 20 triệu");
    expect(outLines.join("\n")).toContain("notice_period: 1 tháng");
    await answersCommand(ctx, ["unset", "notice_period"]);
    expect(fs.readFileSync(ctx.config.answersPath, "utf8")).not.toContain("notice_period");

    await secretsCommand(ctx, ["set", "portal_password", "TopSecret!99"]);
    outLines.length = 0;
    await secretsCommand(ctx, ["list"]);
    expect(outLines.join("\n")).toBe("portal_password");
    expect(fs.readFileSync(ctx.config.secretsPath, "utf8")).not.toContain("TopSecret!99");
    expect(ctx.secrets.get("portal_password")).toBe("TopSecret!99");
    await expect(secretsCommand(ctx, ["nonsense"])).rejects.toBeInstanceOf(ConfigError);
  });

  it("runs doctor checks and platforms listing", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const siteUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    try {
      const job = makeJob();
      const gateway = new FakeGateway([job]);
      const { ctx, outLines } = makeContext(gateway, { env: { JOB_AGENT_SITE_URL: siteUrl } });
      writeSnapshot(ctx.config.syncDir, {
        version: 1,
        siteUrl,
        syncedAt: new Date().toISOString(),
        account: { id: "user-1", email: "owner@example.com", name: "Nguyễn Văn A" },
        profile: makeProfile(),
        jobs: [job],
      });
      ctx.secrets.set(SITE_TOKEN_SECRET, "test-site-token");
      const code = await doctorCommand(ctx);
      const output = outLines.join("\n");
      expect(code).toBe(0);
      expect(output).toContain("[ok]   site:");
      expect(output).toContain("[ok]   account:");
      expect(output).toContain("owner@example.com — 1 job(s)");
      expect(output).not.toContain("database");
      expect(output).toContain("[ok]   firefox");
      expect(output).toContain("[warn] llm");

      const offline = makeContext(new FakeGateway([]), {
        json: true,
        env: { JOB_AGENT_SITE_URL: "http://127.0.0.1:1" },
      });
      expect(await doctorCommand(offline.ctx)).toBe(1);
      const offlineReport = JSON.parse(offline.outLines[0]!);
      expect(offlineReport.ok).toBe(false);
      expect(offlineReport.checks.map((check: { name: string }) => check.name)).toContain("site");
      const accountWarn = offlineReport.checks.find((check: { name: string }) => check.name === "account");
      expect(accountWarn.status).toBe("warn");
      const checks = offlineReport.checks as Array<{ name: string; status: string; detail: string }>;
      expect(checks.map((check) => check.name)).toEqual(expect.arrayContaining(["browser", "firefox", "chrome", "brave"]));
      expect(checks.find((check) => check.name === "browser")?.detail).toContain("Firefox");

      outLines.length = 0;
      expect(await platformsCommand(ctx)).toBe(0);
      const jsonCtx = makeContext(gateway, { json: true });
      expect(await platformsCommand(jsonCtx.ctx)).toBe(0);
      const parsed = JSON.parse(jsonCtx.outLines[0]!);
      expect(parsed.adapters).toHaveLength(18);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("doctor fails when the selected browser is not available", async () => {
    const { ctx, outLines } = makeContext(new FakeGateway([makeJob()]), {
      env: {
        JOB_AGENT_SITE_URL: "http://127.0.0.1:1",
        JOB_AGENT_BROWSER: "chrome",
        JOB_AGENT_BROWSER_EXECUTABLE_PATH: "/definitely/missing/chrome",
      },
      json: true,
    });
    expect(await doctorCommand(ctx)).toBe(1);
    const report = JSON.parse(outLines[0]!);
    expect(report.ok).toBe(false);
    const browser = report.checks.find((check: { name: string }) => check.name === "browser");
    expect(browser?.status).toBe("fail");
    expect(browser?.detail).toContain("Chrome");
  });
});

describe("queue workflow commands", () => {
  it("selects, lists, skips and reports application status", async () => {
    const jobA = makeJob({ listingId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", jobId: "job-a", url: "https://example.com/a" });
    const jobB = makeJob({ listingId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", jobId: "job-b", url: "https://example.com/b" });
    const jobC = makeJob({ listingId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", jobId: "job-a", url: "https://example.com/c" });
    const gateway = new FakeGateway([jobA, jobB, jobC]);
    const { ctx, outLines } = makeContext(gateway);
    expect(await selectCommand(ctx, [jobA.listingId!, jobB.listingId!])).toBe(0);
    expect(ctx.store.listApplications().map((record) => record.status)).toEqual(["pending", "pending"]);
    expect(outLines.join("\n")).toContain("Selected (Pending)");

    outLines.length = 0;
    expect(await queueCommand(ctx, { status: "pending" })).toBe(0);
    expect(outLines.join("\n")).toContain("Nhân Viên Kế Toán");
    expect(outLines.join("\n")).toContain("Pending: 2");

    outLines.length = 0;
    expect(await selectCommand(ctx, [jobC.listingId!])).toBe(0);
    expect(outLines.join("\n")).toContain("Duplicate skipped");
    expect(outLines.join("\n")).toContain("already_in_queue");

    outLines.length = 0;
    expect(await skipCommand(ctx, [jobA.listingId!], { reason: "not interested" })).toBe(0);
    expect(outLines.join("\n")).toContain("Skipped:");
    expect(ctx.store.getApplication(jobA.listingId!)!.status).toBe("skipped");

    ctx.store.setStatus(jobB.listingId!, "applied", {
      reason: "submitted",
      confirmation: {
        verdict: "submitted",
        evidence: "Thank you",
        finalUrl: "https://example.com/thanks",
        screenshotPath: "/tmp/p.png",
        pageTextExcerpt: "Thank you",
        checkedAt: new Date().toISOString(),
      },
    });
    outLines.length = 0;
    expect(await statusCommand(ctx, [jobB.listingId!])).toBe(0);
    const statusText = outLines.join("\n");
    expect(statusText).toContain("Status: Applied");
    expect(statusText).toContain("Thank you");
    expect(statusText).toContain("History:");

    // Applied jobs are protected from skip.
    outLines.length = 0;
    await skipCommand(ctx, [jobB.listingId!], {});
    expect(ctx.store.getApplication(jobB.listingId!)!.status).toBe("applied");
  });

  it("recommends jobs deterministically without an LLM key and stores matches", async () => {
    const job = makeJob({
      listingId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      url: "https://example.com/c",
      jdRequirements: "Yêu cầu:\n- JavaScript\n- React",
      jdDescription: null,
      description: null,
    });
    const gateway = new FakeGateway([job]);
    const { ctx, outLines } = makeContext(gateway);
    expect(await recommendCommand(ctx, { limit: "5" })).toBe(0);
    const output = outLines.join("\n");
    expect(output).toContain("Nhân Viên Kế Toán");
    expect(output).toContain("50");
    expect(Object.keys(ctx.store.load().matches)).toContain(job.listingId);
    await expect(recommendCommand(ctx, { ai: true })).rejects.toBeInstanceOf(ConfigError);
  });

  it("validates apply arguments and empty queue before opening a browser", async () => {
    const gateway = new FakeGateway([makeJob()]);
    const noKey = makeContext(gateway);
    await expect(applyCommand(noKey.ctx, [], {})).rejects.toBeInstanceOf(ConfigError);
    await expect(applyCommand(noKey.ctx, ["id"], { all: true })).rejects.toBeInstanceOf(ConfigError);

    const ready = makeContext(gateway, {
      env: { JOB_AGENT_LLM_API_KEY: "sk-test-key" },
    });
    await expect(applyCommand(ready.ctx, [], {})).rejects.toBeInstanceOf(ConfigError);
    await expect(applyCommand(ready.ctx, ["id"], { all: true })).rejects.toBeInstanceOf(ConfigError);
    expect(await applyCommand(ready.ctx, [], { all: true })).toBe(0);
    expect(ready.infoLines.join("\n")).toContain("No pending jobs in the queue");
  });
});

describe("CLI entrypoint", () => {
  it("prints help and returns errors for unknown commands", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await main(["--help"])).toBe(0);
      expect(logSpy.mock.calls.join("\n")).toContain("Personal AI Job Application Tool");
      expect(await main(["unknown-command", "--home", makeTempDir()])).toBe(1);
      expect(errorSpy.mock.calls.join("\n")).toContain("Unknown command");
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
