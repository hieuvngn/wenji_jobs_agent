import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasBundledHeadlessShell } from "../src/browser/resolver";
import { makeTempDir } from "./helpers";

describe("bundled headless shell detection", () => {
  it("detects chromium_headless_shell revisions under PLAYWRIGHT_BROWSERS_PATH", () => {
    const root = makeTempDir("pw-browsers-");
    expect(hasBundledHeadlessShell({ PLAYWRIGHT_BROWSERS_PATH: root })).toBe(false);
    fs.mkdirSync(path.join(root, "chromium_headless_shell-1243"));
    expect(hasBundledHeadlessShell({ PLAYWRIGHT_BROWSERS_PATH: root })).toBe(true);
    expect(hasBundledHeadlessShell({})).toBe(false);
  });
});
