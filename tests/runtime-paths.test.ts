import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadAtsPlugins } from "../src/adapters/ats";
import { isPackagedRuntime, loadConfig, packageRoot, repoRoot } from "../src/config";
import { makeTempDir } from "./helpers";

const previousAppRoot = process.env.JOB_AGENT_APP_ROOT;
const previousPackaged = process.env.JOB_AGENT_PACKAGED;

function restoreEnv(): void {
  if (previousAppRoot === undefined) delete process.env.JOB_AGENT_APP_ROOT;
  else process.env.JOB_AGENT_APP_ROOT = previousAppRoot;
  if (previousPackaged === undefined) delete process.env.JOB_AGENT_PACKAGED;
  else process.env.JOB_AGENT_PACKAGED = previousPackaged;
}

afterEach(restoreEnv);

describe("packaged runtime paths", () => {
  it("honors JOB_AGENT_APP_ROOT and switches repoRoot behavior", () => {
    const appRoot = makeTempDir("job-agent-app-");
    process.env.JOB_AGENT_APP_ROOT = appRoot;
    delete process.env.JOB_AGENT_PACKAGED;
    expect(packageRoot()).toBe(path.resolve(appRoot));
    expect(repoRoot()).toBe(path.dirname(path.resolve(appRoot)));
    process.env.JOB_AGENT_PACKAGED = "1";
    expect(isPackagedRuntime()).toBe(true);
    expect(repoRoot()).toBe(path.resolve(appRoot));
  });

  it("skips repository .env files when packaged", () => {
    const appRoot = makeTempDir("job-agent-app-");
    const home = makeTempDir("job-agent-home-");
    fs.writeFileSync(path.join(appRoot, ".env"), "APP_URL=https://from-dotenv.example\n");
    process.env.JOB_AGENT_APP_ROOT = appRoot;
    delete process.env.JOB_AGENT_PACKAGED;
    expect(loadConfig({ env: {}, homeDir: home }).siteUrl).toBe("https://from-dotenv.example");
    process.env.JOB_AGENT_PACKAGED = "1";
    expect(loadConfig({ env: {}, homeDir: home }).siteUrl).toBe("http://localhost:3000");
  });

  it("loads ATS plugins from top-level plugins/ats", () => {
    delete process.env.JOB_AGENT_APP_ROOT;
    delete process.env.JOB_AGENT_PACKAGED;
    const plugins = loadAtsPlugins(true);
    expect(plugins.some((plugin) => plugin.file === "greenhouse.md")).toBe(true);
  });
});
