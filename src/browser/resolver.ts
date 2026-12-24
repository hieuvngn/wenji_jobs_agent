import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { firefox } from "playwright";
import type { BrowserEngine } from "../types";

export type BrowserBinaryResolution = {
  engine: BrowserEngine;
  path: string | null;
  source: "playwright" | "manual" | "auto" | null;
  invalidManualPath?: string;
};

export type ResolveBrowserBinaryOptions = {
  configuredPath?: string | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  exists?: (candidate: string) => boolean;
  isExecutable?: (candidate: string) => boolean;
};

function expandHome(value: string, homeDir: string): string {
  if (value === "~") return homeDir;
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(homeDir, value.slice(2));
  return value;
}

function defaultIsExecutable(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    if (!fs.statSync(candidate).isFile()) return false;
    if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function pathCandidates(
  names: readonly string[],
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string[] {
  const sep = platform === "win32" ? ";" : ":";
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const dirs = (env.PATH ?? env.Path ?? "").split(sep).map((dir) => dir.trim()).filter(Boolean);
  const out: string[] = [];
  for (const dir of dirs) for (const name of names) out.push(join(dir, name));
  return out;
}

function chromeCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir: string): string[] {
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(
      (root): root is string => Boolean(root),
    );
    return [
      ...roots.map((root) => path.win32.join(root, "Google", "Chrome", "Application", "chrome.exe")),
      ...pathCandidates(["chrome.exe", "chrome"], env, platform),
    ];
  }
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      path.posix.join(homeDir, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      ...pathCandidates(["google-chrome", "google-chrome-stable"], env, platform),
    ];
  }
  return [
    ...pathCandidates(["google-chrome", "google-chrome-stable"], env, platform),
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/opt/google/chrome/google-chrome",
  ];
}

function braveCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir: string): string[] {
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(
      (root): root is string => Boolean(root),
    );
    return [
      ...roots.map((root) =>
        path.win32.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      ),
      ...pathCandidates(["brave.exe", "brave"], env, platform),
    ];
  }
  if (platform === "darwin") {
    return [
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      path.posix.join(homeDir, "Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
      ...pathCandidates(["brave-browser", "brave"], env, platform),
    ];
  }
  return [
    ...pathCandidates(["brave-browser", "brave"], env, platform),
    "/usr/bin/brave-browser",
    "/usr/bin/brave",
    "/opt/brave.com/brave/brave-browser",
    "/snap/bin/brave",
  ];
}

export function hasBundledHeadlessShell(env: NodeJS.ProcessEnv = process.env): boolean {
  const root = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (!root) return false;
  try {
    return fs.readdirSync(root).some((name) => name.startsWith("chromium_headless_shell-"));
  } catch {
    return false;
  }
}

export function resolveBrowserBinary(
  engine: BrowserEngine,
  options: ResolveBrowserBinaryOptions = {},
): BrowserBinaryResolution {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? env.HOME ?? env.USERPROFILE ?? os.homedir();
  const exists = options.exists ?? ((candidate: string) => fs.existsSync(candidate));
  const isExecutable =
    options.isExecutable ?? ((candidate: string) => defaultIsExecutable(candidate, platform));
  const usable = (candidate: string) => exists(candidate) && isExecutable(candidate);

  if (engine === "firefox") {
    let executable = "";
    try {
      executable = firefox.executablePath();
    } catch {
      executable = "";
    }
    return executable && usable(executable)
      ? { engine, path: executable, source: "playwright" }
      : { engine, path: null, source: null };
  }

  const configured = options.configuredPath?.trim() ?? "";
  if (configured) {
    const normalized = path.resolve(expandHome(configured, homeDir));
    if (usable(normalized)) return { engine, path: normalized, source: "manual" };
    return { engine, path: null, source: "manual", invalidManualPath: normalized };
  }

  const candidates =
    engine === "chrome"
      ? chromeCandidates(platform, env, homeDir)
      : braveCandidates(platform, env, homeDir);
  for (const candidate of [...new Set(candidates)]) {
    if (usable(candidate)) return { engine, path: candidate, source: "auto" };
  }
  return { engine, path: null, source: null };
}
