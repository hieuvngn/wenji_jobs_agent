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
  "chefjob",
  "chotca",
  "eaut",
  "freehire",
  "glints",
  "hanu",
  "hotelcareer",
  "hoteljob",
  "hrchannels",
  "hus",
  "hust",
  "itviec",
  "jobsgo",
  "muaban",
  "neu",
  "sanketoan",
  "seibconnect",
  "tmu",
  "topdev",
  "tuoitre",
  "tuyencongnhan",
  "uet",
  "ussh",
  "utc",
  "vieclam-gov",
  "vieclam24h",
  "vieclambinhduong",
  "vieclamdongnai",
  "vieclamnhamay",
  "vieclamtot",
  "viecoday",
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
    expect(adapters.filter((a) => a.id !== "generic")).toHaveLength(36);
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

  it("covers the 2026-12-24 CSV portal batch with source/host mapping and apply entry rules", () => {
    const newSources = [
      "chefjob",
      "chotca",
      "glints",
      "hanu",
      "hotelcareer",
      "hus",
      "muaban",
      "sanketoan",
      "seibconnect",
      "tmu",
      "tuoitre",
      "tuyencongnhan",
      "uet",
      "ussh",
      "utc",
      "vieclam-gov",
      "vieclambinhduong",
      "vieclamdongnai",
      "viecoday",
    ];
    for (const source of newSources) {
      expect(adapterForJob({ source, url: "https://example.invalid/job" }).id, source).toBe(source);
    }

    // Host fallback for the JobOKO white-label/university family.
    expect(adapterForUrl("https://vieclam.uet.vnu.edu.vn/thuc-tap-x-jxi123")?.id).toBe("uet");
    expect(adapterForUrl("https://vieclam.fit.utc.edu.vn/x-jxi1")?.id).toBe("utc");
    expect(adapterForUrl("https://seibconnect.com/x-jxi6844641")?.id).toBe("seibconnect");

    // Tuoi Tre is a CareerViet white-label with the same apply route.
    const tuoitreJob = makeJob({
      source: "tuoitre",
      url: "https://vieclam.tuoitre.vn/vi/tim-viec-lam/nhan-vien-bao-tri.35C8F677.html",
      externalId: "35C8F677",
    });
    expect(initialNavigateUrl(tuoitreJob)).toBe(
      "https://vieclam.tuoitre.vn/vi/jobseekers/jobs/apply?job_id=35C8F677",
    );

    // Sanketoan public quick-apply rewrite.
    const sanketoanJob = makeJob({
      source: "sanketoan",
      url: "https://sanketoan.vn/cong-viec/tuyen-dung-ke-toan-kho-38731",
    });
    expect(initialNavigateUrl(sanketoanJob)).toBe(
      "https://sanketoan.vn/ung-tuyen-ngay/tuyen-dung-ke-toan-kho-38731",
    );

    // JobOKO family: detail slug ending -jxi<id> maps to /ung-tuyen-j<id>.
    const husJob = makeJob({
      source: "hus",
      url: "https://vieclam.hus.vnu.edu.vn/some-job-jxi6904550",
    });
    expect(initialNavigateUrl(husJob)).toBe("https://vieclam.hus.vnu.edu.vn/ung-tuyen-j6904550");

    // Manual-only boards short-circuit the form engine.
    expect(adapterById("hanu")?.manualOnly).toBe(true);
    expect(adapterById("vieclamdongnai")?.manualOnly).toBe(true);

    // Login-gated portals expose their login entry.
    expect(adapterById("vieclam-gov")?.loginUrl).toContain("/personal-login");
    expect(adapterById("chotca")?.loginUrl).toContain("/dang-nhap");
    expect(adapterById("vieclambinhduong")?.loginUrl).toContain("/dang-nhap/ung-vien");
  });

  it("covers all 10 university career boards and keeps the 26+10 source split", () => {
    // Authoritative university list from the website owner (2026-12-30).
    // FTU's portal is the JobOKO white-label seibconnect.com.
    const UNIVERSITY_PORTALS: Record<string, string> = {
      EAUT: "eaut",
      NEU: "neu",
      HUST: "hust",
      TMU: "tmu",
      HANU: "hanu",
      HUS: "hus",
      UET: "uet",
      USSH: "ussh",
      UTC: "utc",
      FTU: "seibconnect",
    };
    const universitySourceIds = new Set(Object.values(UNIVERSITY_PORTALS));
    expect(Object.keys(UNIVERSITY_PORTALS)).toHaveLength(10);

    for (const [code, source] of Object.entries(UNIVERSITY_PORTALS)) {
      const adapter = adapterById(source);
      expect(adapter, `${code} -> ${source}`).not.toBeNull();
      expect(adapter!.sources).toContain(source);
    }

    // FTU must be discoverable by its university name, not only its brand.
    expect(adapterById("seibconnect")?.label).toMatch(/FTU/);
    expect(adapterById("seibconnect")?.notes).toMatch(/Ngoại thương|FTU/);

    const realAdapters = listAdapters().filter((a) => a.id !== "generic");
    expect(realAdapters).toHaveLength(36);
    const platformAdapters = realAdapters.filter((a) => !universitySourceIds.has(a.id));
    expect(platformAdapters).toHaveLength(26);
    expect(realAdapters.filter((a) => universitySourceIds.has(a.id))).toHaveLength(10);
  });
});
