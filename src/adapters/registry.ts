import type { JobPosting } from "../types";
import { applyAtsPath, atsPluginForUrl, hostMatches, universalPlugins, type AtsPlugin } from "./ats";
import { adapter123job } from "./platforms/123job";
import { adapterCareerlink } from "./platforms/careerlink";
import { adapterCareerviet } from "./platforms/careerviet";
import { adapterChefjob } from "./platforms/chefjob";
import { adapterChotca } from "./platforms/chotca";
import { adapterEaut } from "./platforms/eaut";
import { adapterFreehire } from "./platforms/freehire";
import { adapterGeneric } from "./platforms/generic";
import { adapterGlints } from "./platforms/glints";
import { adapterHanu } from "./platforms/hanu";
import { adapterHotelcareer } from "./platforms/hotelcareer";
import { adapterHoteljob } from "./platforms/hoteljob";
import { adapterHrchannels } from "./platforms/hrchannels";
import { adapterHus } from "./platforms/hus";
import { adapterHust } from "./platforms/hust";
import { adapterItviec } from "./platforms/itviec";
import { adapterJobsgo } from "./platforms/jobsgo";
import { adapterMuaban } from "./platforms/muaban";
import { adapterNeu } from "./platforms/neu";
import { adapterSanketoan } from "./platforms/sanketoan";
import { adapterSeibconnect } from "./platforms/seibconnect";
import { adapterTmu } from "./platforms/tmu";
import { adapterTopdev } from "./platforms/topdev";
import { adapterTuoitre } from "./platforms/tuoitre";
import { adapterTuyencongnhan } from "./platforms/tuyencongnhan";
import { adapterUet } from "./platforms/uet";
import { adapterUssh } from "./platforms/ussh";
import { adapterUtc } from "./platforms/utc";
import { adapterVieclamGov } from "./platforms/vieclam-gov";
import { adapterVieclam24h } from "./platforms/vieclam24h";
import { adapterVieclambinhduong } from "./platforms/vieclambinhduong";
import { adapterVieclamdongnai } from "./platforms/vieclamdongnai";
import { adapterVieclamnhamay } from "./platforms/vieclamnhamay";
import { adapterVieclamtot } from "./platforms/vieclamtot";
import { adapterViecoday } from "./platforms/viecoday";
import { adapterVietnamworks } from "./platforms/vietnamworks";
import { adapterYbox } from "./platforms/ybox";
import type { PlatformAdapter } from "./types";

const PLATFORM_ADAPTERS: PlatformAdapter[] = [
  adapter123job,
  adapterCareerlink,
  adapterCareerviet,
  adapterChefjob,
  adapterChotca,
  adapterEaut,
  adapterFreehire,
  adapterGlints,
  adapterHanu,
  adapterHotelcareer,
  adapterHoteljob,
  adapterHrchannels,
  adapterHus,
  adapterHust,
  adapterItviec,
  adapterJobsgo,
  adapterMuaban,
  adapterNeu,
  adapterSanketoan,
  adapterSeibconnect,
  adapterTmu,
  adapterTopdev,
  adapterTuoitre,
  adapterTuyencongnhan,
  adapterUet,
  adapterUssh,
  adapterUtc,
  adapterVieclamGov,
  adapterVieclam24h,
  adapterVieclambinhduong,
  adapterVieclamdongnai,
  adapterVieclamnhamay,
  adapterVieclamtot,
  adapterViecoday,
  adapterVietnamworks,
  adapterYbox,
];

export function listAdapters(): PlatformAdapter[] {
  return [...PLATFORM_ADAPTERS, adapterGeneric];
}

export function adapterById(id: string): PlatformAdapter | null {
  const wanted = id.trim().toLowerCase();
  if (adapterGeneric.id === wanted) return adapterGeneric;
  for (const adapter of PLATFORM_ADAPTERS) {
    if (adapter.id.toLowerCase() === wanted) return adapter;
    if (adapter.sources.some((source) => source.toLowerCase() === wanted)) return adapter;
  }
  return null;
}

function hostOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function adapterForUrl(url: string): PlatformAdapter | null {
  const host = hostOf(url);
  if (!host) return null;
  return PLATFORM_ADAPTERS.find((adapter) => hostMatches(adapter.hosts, host)) ?? null;
}

export function adapterForJob(job: Pick<JobPosting, "source" | "url">): PlatformAdapter {
  const bySource = PLATFORM_ADAPTERS.find((adapter) => adapter.sources.includes(job.source));
  if (bySource) return bySource;
  return adapterForUrl(job.url) ?? adapterGeneric;
}

export function resolveApplyUrl(job: JobPosting, adapter: PlatformAdapter): string {
  if (adapter.resolveApplyUrl) {
    const resolved = adapter.resolveApplyUrl(job);
    if (resolved) return resolved;
  }
  return job.url;
}

/** Login URL for `job-agent login <platform>`; falls back to the adapter's first host root. */
export function loginUrlFor(adapter: PlatformAdapter): string | null {
  if (adapter.loginUrl) return adapter.loginUrl;
  if (adapter.hosts[0]) return `https://${adapter.hosts[0]}/`;
  return null;
}

const COMMON_LOGIN_PATHS: RegExp[] = [
  /\/sign[_-]?in(?=[/?#]|$)/i,
  /\/log[_-]?in(?:[_/?#]|$)/i,
  /\/dang-nhap(?=[/?#]|$)/i,
  /\/auth\/login(?=[/?#]|$)/i,
  /\/account\/loginpopup(?=[/?#]|$)/i,
  /^https?:\/\/login\.icims\.com/i,
  /^https?:\/\/id\.chotot\.com\/(?:login|signin)(?:[/?#]|$)/i,
];

export function isLoginUrl(url: string, adapter?: PlatformAdapter | null): boolean {
  if (COMMON_LOGIN_PATHS.some((pattern) => pattern.test(url))) return true;
  return Boolean(adapter?.loginUrlPatterns?.some((pattern) => pattern.test(url)));
}

export type GuidanceInput = {
  adapter: PlatformAdapter;
  finalUrl: string;
  atsPlugin?: AtsPlugin | null;
};

/**
 * Compose prompt guidance: source adapter guidance, then matched ATS plugin
 * guidance (or a generic note), then the universal menus rules from AIHawk.
 */
export function guidanceFor(input: GuidanceInput): string {
  const ats = input.atsPlugin ?? atsPluginForUrl(input.finalUrl);
  const parts: string[] = [];
  parts.push(
    `About this job source (${input.adapter.label}, verification: ${input.adapter.verification}):\n${input.adapter.guidance}`,
  );
  if (ats) {
    parts.push(`About this ATS site (${ats.name} plugin):\n${ats.guidance}`);
  } else {
    parts.push(
      "About this site: no site-specific plugin matched. Read the page carefully, use browser_snapshot before acting, and follow the general rules.",
    );
  }
  const universal = universalPlugins();
  if (universal.length > 0) {
    parts.push(
      `On every site, not only this one:\n\n${universal.map((plugin) => plugin.guidance).join("\n\n")}`,
    );
  }
  return parts.join("\n\n");
}

/** Resolve the URL to navigate first, including ATS apply_path for direct ATS URLs. */
export function initialNavigateUrl(job: JobPosting): string {
  const adapter = adapterForJob(job);
  const base = resolveApplyUrl(job, adapter);
  if (adapter.id === adapterFreehire.id || adapter.id === adapterCareerviet.id) return base;
  return applyAtsPath(base, atsPluginForUrl(base));
}

/** After a redirect/networking nav, apply ATS apply_path when the ATS posting URL was reached. */
export function ensureAtsEntryUrl(finalUrl: string): { url: string; atsPlugin: AtsPlugin | null } {
  const plugin = atsPluginForUrl(finalUrl);
  if (!plugin) return { url: finalUrl, atsPlugin: null };
  return { url: applyAtsPath(finalUrl, plugin), atsPlugin: plugin };
}

const CHALLENGE_PATTERNS: RegExp[] = [
  /just a moment/i,
  /chờ một chút/i,
  /xác minh bảo mật/i,
  /verify you are human/i,
  /checking your browser/i,
  /attention required!?\s*\|\s*cloudflare/i,
  /enable javascript and cookies to continue/i,
  /403 forbidden/i,
  /access denied/i,
];

/** Detect interstitial anti-bot/challenge pages that must be handled manually, never bypassed. */
export function detectChallengePage(page: { url: string; title: string; text: string }): string | null {
  const haystack = `${page.title}\n${page.text.slice(0, 4000)}`;
  for (const pattern of CHALLENGE_PATTERNS) {
    if (pattern.test(haystack)) {
      const match = pattern.exec(haystack);
      return match ? match[0] : "challenge";
    }
  }
  if (/\/cdn-cgi\/challenge-platform\//i.test(page.url)) return "cloudflare challenge";
  return null;
}
