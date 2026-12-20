#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(dir, "..");
const cli = path.join(pkgRoot, "src", "cli.ts");

const result = spawnSync(process.execPath, ["--import", "tsx", cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: pkgRoot,
  env: process.env,
});
process.exit(result.status ?? 1);
