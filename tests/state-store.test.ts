import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { jobRefFor, normalizeJobUrl, StateStore } from "../src/store/state-store";
import type { JobPosting, MatchResult } from "../src/types";
import { makeJob, makeTempDir } from "./helpers";

function selectInput(job: JobPosting, platform = "careerviet") {
  return { job, platform, applyUrl: job.url };
}

describe("state store", () => {
  it("selects jobs into Pending, records history and persists atomically with 0600", () => {
    const dir = makeTempDir();
    const store = new StateStore(path.join(dir, "state.json"));
    const job = makeJob();
    const result = store.selectJobs([selectInput(job)]);
    expect(result.selected).toHaveLength(1);
    const record = result.selected[0]!;
    expect(record.id).toBe(job.listingId);
    expect(record.status).toBe("pending");
    expect(record.history).toHaveLength(1);
    expect(record.history[0]!.to).toBe("pending");

    const raw = fs.readFileSync(path.join(dir, "state.json"), "utf8");
    expect(JSON.parse(raw).applications[record.id].status).toBe("pending");
    expect(fs.statSync(path.join(dir, "state.json")).mode & 0o777).toBe(0o600);

    // Selecting again is idempotent.
    const again = store.selectJobs([selectInput(job)]);
    expect(again.selected).toHaveLength(1);
    expect(store.listApplications()[0]!.history).toHaveLength(1);
  });

  it("transitions Pending -> Processing -> Applied with timestamps and history", () => {
    const store = new StateStore(path.join(makeTempDir(), "state.json"));
    const job = makeJob();
    store.selectJobs([selectInput(job)]);
    const t1 = new Date("2026-12-18T01:00:00Z");
    const t2 = new Date("2026-12-18T01:05:00Z");
    const processing = store.setStatus(job.listingId!, "processing", {}, { note: "start" }, t1);
    expect(processing.status).toBe("processing");
    expect(processing.startedAt).toBe(t1.toISOString());
    const applied = store.setStatus(
      job.listingId!,
      "applied",
      {
        reason: "submitted",
        confirmation: {
          verdict: "submitted",
          evidence: "Thank you for applying",
          finalUrl: "https://example.com/thanks",
          screenshotPath: "/tmp/proof.png",
          pageTextExcerpt: "Thank you for applying",
          checkedAt: t2.toISOString(),
        },
      },
      { reason: "submitted" },
      t2,
    );
    expect(applied.status).toBe("applied");
    expect(applied.finishedAt).toBe(t2.toISOString());
    expect(applied.confirmation?.verdict).toBe("submitted");
    expect(applied.history.map((entry) => entry.to)).toEqual(["pending", "processing", "applied"]);
  });

  it("normalizes tracking params and blocks duplicates across listing, jobId and URL", () => {
    expect(normalizeJobUrl("https://Example.com/a/b/?utm_source=x&id=1#frag")).toBe("https://example.com/a/b?id=1");
    expect(normalizeJobUrl("https://freehire.me/api/v1/go/slug?src=web")).toBe("https://freehire.me/api/v1/go/slug");

    const store = new StateStore(path.join(makeTempDir(), "state.json"));
    const job = makeJob();
    store.selectJobs([selectInput(job)]);
    store.setStatus(job.listingId!, "applied");

    expect(store.checkDuplicate(job).duplicate).toBe(true);
    if (store.checkDuplicate(job).duplicate) {
      expect(store.checkDuplicate(job)).toMatchObject({ reason: "already_applied" });
    }
    expect(store.checkDuplicate({ ...job, listingId: "44444444-4444-4444-8444-444444444444" })).toMatchObject({
      duplicate: true,
      reason: "already_applied",
    });
    expect(
      store.checkDuplicate({
        ...job,
        listingId: "55555555-5555-4555-8555-555555555555",
        jobId: "different-job",
        url: "https://careerviet.vn/vi/tim-viec-lam/other.99.html",
      }).duplicate,
    ).toBe(false);
    expect(
      store.checkDuplicate(
        { ...job, listingId: "66666666-6666-4666-8666-666666666666" },
        { allowResubmit: true },
      ).duplicate,
    ).toBe(false);
  });

  it("allows retry after failure/login-required but protects skipped/applied states", () => {
    const store = new StateStore(path.join(makeTempDir(), "state.json"));
    const job = makeJob();
    store.selectJobs([selectInput(job)]);
    store.setStatus(job.listingId!, "requires_action", { reason: "login", error: "login required" });
    expect(store.checkDuplicate(job).duplicate).toBe(false);
    const selected = store.selectJobs([selectInput(job)]);
    expect(selected.selected[0]!.status).toBe("pending");
    expect(selected.selected[0]!.reason).toBeUndefined();

    const skipped = store.skipJobs([job.listingId!], "user_skipped", "not interested");
    expect(skipped[0]).toMatchObject({ changed: true, outcome: "skipped" });
    expect(store.getApplication(job.listingId!)!.status).toBe("skipped");
    expect(store.checkDuplicate(job).duplicate).toBe(false);

    // Reactivating skipped job is allowed via select.
    expect(store.selectJobs([selectInput(job)]).selected[0]!.status).toBe("pending");

    // Applied/submit-attempted jobs are protected from skip.
    store.recordSubmitAttempt(job.listingId!, job.source);
    expect(store.skipJobs([job.listingId!])[0]).toMatchObject({ outcome: "protected" });
    store.setStatus(job.listingId!, "requires_action");
    expect(store.checkDuplicate(job)).toMatchObject({ duplicate: true, reason: "submit_already_attempted" });
  });

  it("enforces hourly and daily submission rate limits", () => {
    const store = new StateStore(path.join(makeTempDir(), "state.json"));
    const base = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const job = makeJob();
    store.selectJobs([selectInput(job)]);
    for (let index = 0; index < 5; index += 1) {
      store.recordSubmitAttempt(job.listingId!, job.source, new Date(base.getTime() + index * 1000));
    }
    const hourLimited = store.checkRateLimit({ maxPerHour: 5, maxPerDay: 20 }, new Date(base.getTime() + 60_000));
    expect(hourLimited.allowed).toBe(false);
    if (!hourLimited.allowed) expect(hourLimited.reason).toBe("hour_limit");
    expect(store.getApplication(job.listingId!)!.submitAttempts).toBe(5);

    const nextHour = store.checkRateLimit({ maxPerHour: 5, maxPerDay: 20 }, new Date(base.getTime() + 2 * 60 * 60 * 1000));
    expect(nextHour.allowed).toBe(true);

    for (let index = 0; index < 15; index += 1) {
      store.recordSubmitAttempt(job.listingId!, job.source, new Date(base.getTime() + 2 * 3600_000 + index * 1000));
    }
    const dayLimited = store.checkRateLimit({ maxPerHour: 100, maxPerDay: 20 }, new Date(base.getTime() + 2 * 3600_000 + 60_000));
    expect(dayLimited.allowed).toBe(false);
    if (!dayLimited.allowed) expect(dayLimited.reason).toBe("day_limit");
  });

  it("recovers stale Processing records differently before and after a submit click", () => {
    const store = new StateStore(path.join(makeTempDir(), "state.json"));
    const jobBefore = makeJob({ listingId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", url: "https://example.com/a" });
    const jobAfter = makeJob({ listingId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", url: "https://example.com/b", jobId: "job-b" });
    store.selectJobs([selectInput(jobBefore), selectInput(jobAfter)]);
    store.setStatus(jobBefore.listingId!, "processing");
    store.setStatus(jobAfter.listingId!, "processing");
    store.recordSubmitAttempt(jobAfter.listingId!, jobAfter.source);

    const recovered = store.recoverStaleProcessing();
    expect(recovered).toHaveLength(2);
    expect(store.getApplication(jobBefore.listingId!)!.status).toBe("pending");
    expect(store.getApplication(jobAfter.listingId!)!.status).toBe("requires_action");
    expect(store.getApplication(jobAfter.listingId!)!.reason).toBe("interrupted_after_submit");
  });

  it("stores match results by job ref", () => {
    const store = new StateStore(path.join(makeTempDir(), "state.json"));
    const job = makeJob();
    const match: MatchResult = {
      jobRef: jobRefFor(job),
      listingId: job.listingId,
      source: job.source,
      title: job.title,
      company: job.company,
      deterministic: {
        skillScore: 50,
        message: null,
        matchedSkills: ["JavaScript"],
        missingRequired: ["React"],
        missingPreferred: [],
        requiredCoverage: { matched: 1, total: 2, percent: 50 },
        preferredCoverage: { matched: 0, total: 0, percent: 0 },
        unclassified: [],
      },
      ai: null,
      bestScore: 50,
      method: "deterministic",
      computedAt: new Date().toISOString(),
    };
    store.recordMatches([match]);
    expect(store.load().matches[match.jobRef]!.bestScore).toBe(50);
  });
});
