import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browsersDir = path.join(root, "build", "browsers");
fs.mkdirSync(browsersDir, { recursive: true });
const cli = path.join(root, "node_modules", "playwright", "cli.js");
const result = spawnSync(
  process.execPath,
  [cli, "install", "firefox", "chromium", "--only-shell"],
  {
    stdio: "inherit",
    cwd: root,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersDir },
  },
);
if (result.status !== 0) {
  console.error(`Playwright install failed with status ${result.status ?? "unknown"}`);
  process.exit(result.status ?? 1);
}
console.log(`Browsers installed to ${browsersDir}`);
