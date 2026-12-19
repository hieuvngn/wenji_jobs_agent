import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBrowserBinary } from "../src/browser/resolver";
import { makeTempDir } from "./helpers";

const existing = (candidates: string[]) => (candidate: string) => candidates.includes(candidate);
const yes = () => true;

describe("resolveBrowserBinary", () => {
  it("finds Chrome and Brave candidates on Linux", () => {
    const linux = {
      platform: "linux" as const,
      env: { PATH: "/usr/local/bin:/usr/bin", HOME: "/home/u" },
      exists: existing(["/usr/bin/google-chrome"]),
      isExecutable: yes,
    };
    expect(resolveBrowserBinary("chrome", linux)).toEqual({
      engine: "chrome",
      path: "/usr/bin/google-chrome",
      source: "auto",
    });
    expect(resolveBrowserBinary("brave", {
      ...linux,
      exists: existing(["/snap/bin/brave"]),
    })).toEqual({ engine: "brave", path: "/snap/bin/brave", source: "auto" });
  });

  it("finds Chrome and Brave on macOS and Windows candidate paths", () => {
    expect(resolveBrowserBinary("chrome", {
      platform: "darwin",
      env: { HOME: "/Users/u" },
      exists: existing(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]),
      isExecutable: yes,
    }).path).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    expect(resolveBrowserBinary("brave", {
      platform: "darwin",
      env: { HOME: "/Users/u" },
      exists: existing(["/Users/u/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"]),
      isExecutable: yes,
    }).path).toBe("/Users/u/Applications/Brave Browser.app/Contents/MacOS/Brave Browser");
    expect(resolveBrowserBinary("chrome", {
      platform: "win32",
      env: { PROGRAMFILES: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" },
      exists: existing(["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]),
      isExecutable: yes,
    }).path).toBe("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
    expect(resolveBrowserBinary("brave", {
      platform: "win32",
      env: { "PROGRAMFILES(X86)": "C:\\Program Files (x86)" },
      exists: existing(["C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"]),
      isExecutable: yes,
    }).path).toBe("C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe");
  });

  it("prefers manual path, expands ~, and reports invalid manual paths", () => {
    const home = makeTempDir();
    const manual = path.join(home, "bin", "chrome");
    expect(resolveBrowserBinary("chrome", {
      configuredPath: "~/bin/chrome",
      homeDir: home,
      exists: existing([manual]),
      isExecutable: yes,
    })).toEqual({ engine: "chrome", path: manual, source: "manual" });
    expect(resolveBrowserBinary("brave", {
      configuredPath: "/missing/brave",
      exists: () => false,
      isExecutable: yes,
    })).toMatchObject({
      engine: "brave",
      path: null,
      source: "manual",
      invalidManualPath: "/missing/brave",
    });
  });

  it("returns null path when nothing is detected and ignores configuredPath for Firefox", () => {
    expect(resolveBrowserBinary("chrome", {
      platform: "linux",
      env: { PATH: "" },
      exists: () => false,
      isExecutable: yes,
    })).toEqual({ engine: "chrome", path: null, source: null });
    expect(resolveBrowserBinary("firefox", {
      configuredPath: "/not/for/firefox",
      exists: () => true,
      isExecutable: yes,
    }).source).not.toBe("manual");
  });
});
