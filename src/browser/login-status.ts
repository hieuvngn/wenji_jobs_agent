import fs from "node:fs";
import path from "node:path";
import type { PlatformAdapter } from "../adapters/types";
import { atomicWriteFile } from "../store/secrets";

export type BrowserLoginRecord = {
  platform: string;
  platformLabel: string;
  loggedInAt: string;
  cookieNames: string[];
};

export type BrowserLoginStatusMap = Record<string, BrowserLoginRecord>;

type BrowserLoginFile = {
  version: 1;
  platforms: BrowserLoginStatusMap;
};

export const BROWSER_LOGIN_STATUS_FILE = "browser-logins.json";

const TRACKING_COOKIE_RE =
  /^(?:_ga|_gid|_gat|_gcl|_fbp|_fbc|__utm|__cf_bm|cf_clearance|_clck|_clsk|__obref|g_state|frontend_lang|_hj|amplitude|mp_|ajs_|ph_|posthog|intercom|drift|hotjar|hubspot|optimizely|_uet|IDE$|NID$|ANID$|__gsas|GCL$)/i;
const CSRF_COOKIE_RE = /^(?:XSRF|CSRF)(?:[-_]?TOKEN)?$/i;
const AUTH_COOKIE_RE = /(sess|auth|token|login|logged|jwt|user|member|remember|account|identity|sso|credential|sid|uid)/i;

export function browserLoginStatusPath(homeDir: string): string {
  return path.join(homeDir, BROWSER_LOGIN_STATUS_FILE);
}

export function isAuthCookieName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (TRACKING_COOKIE_RE.test(trimmed)) return false;
  if (CSRF_COOKIE_RE.test(trimmed)) return false;
  return AUTH_COOKIE_RE.test(trimmed);
}

export function cookieDomainMatches(host: string, cookieDomain: string): boolean {
  const target = host.replace(/^\./, "").toLowerCase();
  const domain = cookieDomain.replace(/^\./, "").toLowerCase();
  if (!target || !domain) return false;
  return target === domain || target.endsWith(`.${domain}`) || domain.endsWith(`.${target}`);
}

export function platformCookieHosts(adapter: PlatformAdapter): string[] {
  const hosts = [...adapter.hosts];
  if (adapter.loginUrl) {
    try {
      hosts.push(new URL(adapter.loginUrl).hostname);
    } catch {
      // ignore malformed login URL
    }
  }
  return [...new Set(hosts.map((host) => host.trim().toLowerCase()).filter(Boolean))];
}

/**
 * Find cookies that look like an authenticated session for the platform.
 * Used after the user signs in manually in the visible Firefox window.
 */
export function detectLoginCookies(
  adapter: PlatformAdapter,
  cookies: ReadonlyArray<{ name: string; domain: string; value: string }>,
): string[] {
  const hosts = platformCookieHosts(adapter);
  const matched = new Set<string>();
  for (const cookie of cookies) {
    if (!cookie.value) continue;
    if (!hosts.some((host) => cookieDomainMatches(host, cookie.domain))) continue;
    if (!isAuthCookieName(cookie.name)) continue;
    matched.add(cookie.name);
  }
  return [...matched].sort();
}

export function loadBrowserLoginStatus(homeDir: string): BrowserLoginStatusMap {
  const filePath = browserLoginStatusPath(homeDir);
  if (!fs.existsSync(filePath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const raw = (parsed as Partial<BrowserLoginFile>).platforms;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: BrowserLoginStatusMap = {};
  for (const [platform, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const record = value as Partial<BrowserLoginRecord>;
    if (typeof record.loggedInAt !== "string" || Number.isNaN(Date.parse(record.loggedInAt))) continue;
    out[platform] = {
      platform,
      platformLabel: typeof record.platformLabel === "string" && record.platformLabel.trim() ? record.platformLabel : platform,
      loggedInAt: record.loggedInAt,
      cookieNames: Array.isArray(record.cookieNames)
        ? record.cookieNames.filter((name): name is string => typeof name === "string").slice(0, 20)
        : [],
    };
  }
  return out;
}

export function markPlatformLoggedIn(
  homeDir: string,
  platform: string,
  platformLabel: string,
  cookieNames: readonly string[],
  now: Date = new Date(),
): BrowserLoginRecord {
  const status = loadBrowserLoginStatus(homeDir);
  const record: BrowserLoginRecord = {
    platform,
    platformLabel,
    loggedInAt: now.toISOString(),
    cookieNames: [...new Set(cookieNames)].slice(0, 20),
  };
  status[platform] = record;
  const file: BrowserLoginFile = { version: 1, platforms: status };
  atomicWriteFile(browserLoginStatusPath(homeDir), `${JSON.stringify(file, null, 2)}\n`, 0o600);
  return record;
}

export function removePlatformLogin(homeDir: string, platform: string): boolean {
  const status = loadBrowserLoginStatus(homeDir);
  if (!status[platform]) return false;
  delete status[platform];
  const file: BrowserLoginFile = { version: 1, platforms: status };
  atomicWriteFile(browserLoginStatusPath(homeDir), `${JSON.stringify(file, null, 2)}\n`, 0o600);
  return true;
}
