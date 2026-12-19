import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { adapterById } from "../src/adapters/registry";
import {
  browserLoginStatusPath,
  detectLoginCookies,
  isAuthCookieName,
  loadBrowserLoginStatus,
  markPlatformLoggedIn,
  platformCookieHosts,
  removePlatformLogin,
} from "../src/browser/login-status";
import { makeTempDir } from "./helpers";

describe("browser login status", () => {
  it("detects authenticated cookies and ignores analytics/CSRF cookies", () => {
    const cookies = [
      { name: "_ga", domain: ".itviec.com", value: "ga" },
      { name: "_ga_H9FSZTPEGR", domain: ".itviec.com", value: "ga" },
      { name: "cf_clearance", domain: ".itviec.com", value: "cf" },
      { name: "XSRF-TOKEN", domain: ".itviec.com", value: "csrf" },
      { name: "_ITViec_session", domain: "itviec.com", value: "session-value" },
    ];
    const adapter = adapterById("itviec");
    expect(adapter).not.toBeNull();
    expect(detectLoginCookies(adapter!, cookies)).toEqual(["_ITViec_session"]);

    const job = adapterById("123job")!;
    expect(
      detectLoginCookies(job, [
        { name: "123job_auth", domain: ".123job.vn", value: "auth" },
        { name: "123jobvn_session", domain: ".123job.vn", value: "session" },
        { name: "_ga_TV0608EQCJ", domain: ".123job.vn", value: "ga" },
      ]),
    ).toEqual(["123job_auth", "123jobvn_session"]);

    const eaut = adapterById("eaut")!;
    expect(
      detectLoginCookies(eaut, [
        { name: "session_id", domain: "career.eaut.edu.vn", value: "abc" },
        { name: "frontend_lang", domain: "career.eaut.edu.vn", value: "vi" },
      ]),
    ).toEqual(["session_id"]);
  });

  it("rejects empty values and unrelated domains", () => {
    const adapter = adapterById("itviec")!;
    expect(detectLoginCookies(adapter, [{ name: "_ITViec_session", domain: "itviec.com", value: "" }])).toEqual([]);
    expect(detectLoginCookies(adapter, [{ name: "_ITViec_session", domain: "example.com", value: "x" }])).toEqual([]);
    expect(isAuthCookieName("XSRF-TOKEN")).toBe(false);
    expect(isAuthCookieName("_gid")).toBe(false);
    expect(isAuthCookieName("_ITViec_session")).toBe(true);
  });

  it("persists per-engine login status with v2 schema and migrates v1 for firefox", () => {
    const home = makeTempDir();
    const legacy = {
      version: 1,
      platforms: {
        itviec: {
          platform: "itviec",
          platformLabel: "ITviec",
          loggedInAt: "2026-12-19T11:00:00.000Z",
          cookieNames: ["_ITViec_session"],
        },
      },
    };
    fs.writeFileSync(browserLoginStatusPath(home), JSON.stringify(legacy));
    expect(loadBrowserLoginStatus(home, "firefox").itviec?.platformLabel).toBe("ITviec");
    expect(loadBrowserLoginStatus(home, "chrome")).toEqual({});

    const saved = markPlatformLoggedIn(
      home,
      "chrome",
      "itviec",
      "ITviec",
      ["_ITViec_session", "_ITViec_session"],
      new Date("2026-12-19T12:00:00.000Z"),
    );
    expect(saved).toMatchObject({ platform: "itviec", platformLabel: "ITviec", cookieNames: ["_ITViec_session"] });
    const file = JSON.parse(fs.readFileSync(browserLoginStatusPath(home), "utf8"));
    expect(file.version).toBe(2);
    expect(file.browsers.firefox.platforms.itviec.platformLabel).toBe("ITviec");
    expect(file.browsers.chrome.platforms.itviec.loggedInAt).toBe("2026-12-19T12:00:00.000Z");
    expect(file.browsers.brave.platforms).toEqual({});
    expect(fs.statSync(browserLoginStatusPath(home)).mode & 0o777).toBe(0o600);

    fs.writeFileSync(browserLoginStatusPath(home), "{bad-json");
    expect(loadBrowserLoginStatus(home, "firefox")).toEqual({});
  });

  it("removes only the requested engine/platform and keeps other engines intact", () => {
    const home = makeTempDir();
    expect(platformCookieHosts(adapterById("itviec")!)).toEqual(["itviec.com"]);
    markPlatformLoggedIn(home, "firefox", "itviec", "ITviec", ["_ITViec_session"]);
    markPlatformLoggedIn(home, "chrome", "itviec", "ITviec", ["_ITViec_session"]);
    markPlatformLoggedIn(home, "brave", "123job", "123Job", ["123job_auth"]);
    expect(removePlatformLogin(home, "chrome", "itviec")).toBe(true);
    expect(loadBrowserLoginStatus(home, "chrome").itviec).toBeUndefined();
    expect(loadBrowserLoginStatus(home, "firefox").itviec?.platformLabel).toBe("ITviec");
    expect(loadBrowserLoginStatus(home, "brave")["123job"]?.platformLabel).toBe("123Job");
    expect(fs.statSync(browserLoginStatusPath(home)).mode & 0o777).toBe(0o600);
    expect(removePlatformLogin(home, "chrome", "itviec")).toBe(false);
  });
});
