import { describe, expect, it } from "vitest";
import {
  applyAtsPath,
  atsPluginForUrl,
  loadAtsPlugins,
  parseAtsPlugin,
  universalPlugins,
} from "../src/adapters/ats";
import {
  adapterById,
  adapterForJob,
  adapterForUrl,
  detectChallengePage,
  ensureAtsEntryUrl,
  guidanceFor,
  initialNavigateUrl,
  isLoginUrl,
  listAdapters,
  resolveApplyUrl,
} from "../src/adapters/registry";
import { makeJob } from "./helpers";

const EXPECTED_SOURCES = [
  "123job",
  "careerlink",
  "careerviet",
  "eaut",
  "freehire",
  "hoteljob",
  "hrchannels",
  "hust",
  "itviec",
  "jobsgo",
  "neu",
  "topdev",
  "vieclam24h",
  "vieclamnhamay",
  "vieclamtot",
  "vietnamworks",
  "ybox",
];

describe("adapters and ATS plugins", () => {
  it("has one adapter for every project source plus generic", () => {
    const adapters = listAdapters();
    for (const source of EXPECTED_SOURCES) {
      const adapter = adapters.find((item) => item.sources.includes(source));
      expect(adapter, `missing adapter for ${source}`).toBeDefined();
    }
    expect(adapterById("itviec")?.id).toBe("itviec");
    expect(adapterById("generic")?.id).toBe("generic");
    expect(adapterById("unknown")).toBeNull();
    expect(adapters.filter((a) => a.id !== "generic")).toHaveLength(17);
  });

  it("maps jobs by source then host; generic fallback", () => {
    expect(adapterForJob({ source: "topdev", url: "https://topdev.vn/detail-jobs/x-1" }).id).toBe("topdev");
    expect(adapterForJob({ source: "unknown", url: "https://careerviet.vn/vi/tim-viec-lam/a.35.html" }).id).toBe("careerviet");
    expect(adapterForJob({ source: "unknown", url: "https://example.org/job/1" }).id).toBe("generic");
    expect(adapterForUrl("https://boards.greenhouse.io/acme/jobs/1")).toBeNull();
  });

  it("resolves CareerViet direct apply URL and keeps other job URLs", () => {
    const job = makeJob();
    const adapter = adapterForJob(job);
    expect(resolveApplyUrl(job, adapter)).toBe(
      "https://careerviet.vn/vi/jobseekers/jobs/apply?job_id=35C8C1AE",
    );
    expect(initialNavigateUrl(job)).toBe("https://careerviet.vn/vi/jobseekers/jobs/apply?job_id=35C8C1AE");

    const itviecJob = makeJob({
      source: "itviec",
      url: "https://itviec.com/it-jobs/example-job-1234",
      externalId: "1234",
    });
    expect(initialNavigateUrl(itviecJob)).toBe(itviecJob.url);
  });

  it("loads all ATS plugins, matches hosts, applies apply_path once", () => {
    const plugins = loadAtsPlugins(true);
    const sitePlugins = plugins.filter((plugin) => !plugin.always);
    expect(sitePlugins.map((plugin) => plugin.name).sort()).toEqual(
      [
        "ashby",
        "bamboohr",
        "breezy",
        "greenhouse",
        "icims",
        "jazzhr",
        "lever",
        "paylocity",
        "personio",
        "recruitee",
        "smartrecruiters",
        "teamtailor",
        "workable",
        "workday",
      ].sort(),
    );
    expect(universalPlugins().map((plugin) => plugin.name)).toContain("menus");
    const lever = atsPluginForUrl("https://jobs.lever.co/acme/1234");
    expect(lever?.name).toBe("lever");
    expect(atsPluginForUrl("https://jobs.eu.lever.co/acme/1234")?.name).toBe("lever");
    expect(atsPluginForUrl("https://example.com/job")).toBeNull();

    expect(applyAtsPath("https://jobs.lever.co/acme/1234", lever)).toBe(
      "https://jobs.lever.co/acme/1234/apply",
    );
    expect(applyAtsPath("https://jobs.lever.co/acme/1234/apply", lever)).toBe(
      "https://jobs.lever.co/acme/1234/apply",
    );
    expect(applyAtsPath("https://jobs.lever.co/acme/1234?x=1", lever)).toBe(
      "https://jobs.lever.co/acme/1234/apply?x=1",
    );
    const entry = ensureAtsEntryUrl("https://jobs.lever.co/acme/1234");
    expect(entry.url).toBe("https://jobs.lever.co/acme/1234/apply");
    expect(entry.atsPlugin?.name).toBe("lever");
  });

  it("rejects malformed plugin files", () => {
    expect(() => parseAtsPlugin("bad.md", "no frontmatter")).toThrow(/front matter/i);
    expect(() => parseAtsPlugin("bad.md", "---\nname: x\n---\nBody")).toThrow(/hosts/i);
    expect(() => parseAtsPlugin("bad.md", "---\nname: x\nhosts: [a.com]\nwhen: sometimes\n---\nBody")).toThrow(/when/i);
  });

  it("never includes CAPTCHA solving or account/mailbox instructions in plugin prompts", () => {
    for (const plugin of loadAtsPlugins(true)) {
      expect(plugin.guidance).not.toMatch(
        /browser_click_at|account_password|made_account|made_account true|mail\.google|outlook\.live|tick (?:the )?(?:captcha|reCAPTCHA|hCaptcha|Cloudflare|Turnstile) box/i,
      );
    }
  });

  it("composes guidance with adapter, ATS plugin and universal menus", () => {
    const adapter = adapterById("freehire")!;
    const guidance = guidanceFor({
      adapter,
      finalUrl: "https://jobs.lever.co/acme/1234/apply",
    });
    expect(guidance).toContain("Freehire");
    expect(guidance).toContain("lever plugin");
    expect(guidance).toContain("On every site");
    expect(guidance).toContain("browser_snapshot");
  });

  it("detects login URLs and challenge pages", () => {
    expect(isLoginUrl("https://itviec.com/sign_in?applying=true&job=x")).toBe(true);
    expect(isLoginUrl("https://hrchannels.com/Account/LoginPopup?returnurl=x")).toBe(true);
    expect(isLoginUrl("https://id.chotot.com/login?event_source=x")).toBe(true);
    expect(isLoginUrl("https://careerviet.vn/vi/jobseekers/jobs/apply?job_id=35")).toBe(false);
    expect(isLoginUrl("https://www.careerlink.vn/jobseeker/login_check")).toBe(true);

    expect(
      detectChallengePage({
        url: "https://www.vieclamtot.com/abc",
        title: "Chờ một chút...",
        text: "Thực hiện xác minh bảo mật. Trang web này sử dụng dịch vụ bảo mật...",
      }),
    ).toBeTruthy();
    expect(detectChallengePage({ url: "https://jobsgo.vn/a", title: "403 Forbidden", text: "nginx" })).toBeTruthy();
    expect(detectChallengePage({ url: "https://itviec.com/it-jobs/a", title: "Job", text: "Apply now" })).toBeNull();
  });

  it("marks Ybox manual-only and freehire as redirect", () => {
    const ybox = adapterById("ybox")!;
    expect(ybox.manualOnly).toBe(true);
    expect(ybox.supportLevel).toBe("E");
    expect(adapterById("freehire")!.supportLevel).toBe("D");
  });

  it("records pilot-verified public forms and corrects Vieclamnhamay to login-required", () => {
    expect(adapterById("eaut")!.verification).toBe("submit-verified");
    expect(adapterById("neu")!.verification).toBe("submit-verified");
    const vieclamnhamay = adapterById("vieclamnhamay")!;
    expect(vieclamnhamay.supportLevel).toBe("B");
    expect(vieclamnhamay.requiresLogin).toBe(true);
    expect(vieclamnhamay.verification).toBe("login-required-checked");
  });
});
