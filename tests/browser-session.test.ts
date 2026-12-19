import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentError } from "../src/errors";
import {
  BrowserSession,
  browserLabel,
  type BrowserLauncher,
} from "../src/browser/session";
import { makeTempDir } from "./helpers";

function fakeContext() {
  const page = {
    on: () => undefined,
    url: () => "about:blank",
    title: async () => "",
  };
  return {
    pages: () => [page],
    on: () => undefined,
    close: async () => undefined,
  };
}

function makeExecutable(dir: string, name: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, "#!/bin/sh\n");
  fs.chmodSync(file, 0o755);
  return file;
}

describe("BrowserSession", () => {
  it("launches Playwright Firefox by default and exposes the common API", async () => {
    const calls: Array<{ launcher: string; args: unknown[] }> = [];
    const launcher = {
      firefox: {
        launchPersistentContext: async (...args: unknown[]) => {
          calls.push({ launcher: "firefox", args });
          return fakeContext();
        },
      },
      chromium: {
        launchPersistentContext: async (...args: unknown[]) => {
          calls.push({ launcher: "chromium", args });
          return fakeContext();
        },
      },
    } as unknown as BrowserLauncher;
    const profileDir = path.join(makeTempDir(), "firefox-profile");
    const session = await BrowserSession.open({
      engine: "firefox",
      profileDir,
      headless: true,
      launcher,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.launcher).toBe("firefox");
    expect(calls[0]?.args[0]).toBe(profileDir);
    expect(calls[0]?.args[1]).toMatchObject({
      headless: true,
      viewport: { width: 1366, height: 900 },
      locale: "vi-VN",
      acceptDownloads: false,
    });
    expect(calls[0]?.args[1]).not.toHaveProperty("executablePath");
    expect(session.engine).toBe("firefox");
    expect(browserLabel("firefox")).toBe("Firefox");
    await session.close();
  });

  it.each(["chrome", "brave"] as const)("launches Chromium with resolved %s executable", async (engine) => {
    const dir = makeTempDir();
    const executable = makeExecutable(dir, `${engine}-fixture`);
    const calls: Array<{ launcher: string; args: unknown[] }> = [];
    const launcher = {
      firefox: { launchPersistentContext: async () => { throw new Error("wrong launcher"); } },
      chromium: {
        launchPersistentContext: async (...args: unknown[]) => {
          calls.push({ launcher: "chromium", args });
          return fakeContext();
        },
      },
    } as unknown as BrowserLauncher;
    const profileDir = path.join(dir, `${engine}-profile`);
    const session = await BrowserSession.open({
      engine,
      profileDir,
      executablePath: executable,
      headless: true,
      launcher,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.launcher).toBe("chromium");
    expect(calls[0]?.args[1]).toMatchObject({ executablePath: executable });
    expect(session.engine).toBe(engine);
    await session.close();
  });

  it("throws BROWSER_NOT_FOUND for invalid manual path and BROWSER_LAUNCH_FAILED for launch errors", async () => {
    const dir = makeTempDir();
    const invalid = path.join(dir, "missing-browser");
    await expect(
      BrowserSession.open({
        engine: "chrome",
        profileDir: path.join(dir, "chrome-profile"),
        executablePath: invalid,
      }),
    ).rejects.toMatchObject({ code: "BROWSER_NOT_FOUND" });

    const executable = makeExecutable(dir, "brave");
    const launcher = {
      firefox: { launchPersistentContext: async () => fakeContext() },
      chromium: {
        launchPersistentContext: async () => {
          throw new Error("profile in use");
        },
      },
    } as unknown as BrowserLauncher;
    try {
      await BrowserSession.open({
        engine: "brave",
        profileDir: path.join(dir, "brave-profile"),
        executablePath: executable,
        launcher,
      });
      throw new Error("expected launch failure");
    } catch (error) {
      expect(error).toBeInstanceOf(AgentError);
      expect((error as AgentError).code).toBe("BROWSER_LAUNCH_FAILED");
      expect((error as Error).message).toContain("Brave");
    }
  });
});
