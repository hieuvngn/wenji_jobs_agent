import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ensureHomeDirs, loadConfig, parseEnvFile, writeConfigFile } from "../src/config";
import { ConfigError } from "../src/errors";
import { SecretStore } from "../src/store/secrets";
import { makeTempDir } from "./helpers";

describe("config", () => {
  it("applies safe defaults and home override", () => {
    const home = makeTempDir();
    const config = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(config.homeDir).toBe(home);
    expect(config.maxApplicationsPerHour).toBe(5);
    expect(config.maxApplicationsPerDay).toBe(20);
    expect(config.maxFormSteps).toBe(80);
    expect(config.autoSubmit).toBe(false);
    expect(config.dryRun).toBe(false);
    expect(config.siteUrl).toBe("http://localhost:3000");
    expect(config.syncDir).toBe(path.join(home, "sync"));
    expect(config.syncObjectsDir).toBe(path.join(home, "sync", "objects"));
    expect(config.syncTtlMinutes).toBe(15);
    expect(config.llm.baseUrl).toBe("https://api.openai.com/v1");
    expect(config.llm.model).toBe("gpt-4o-mini");
    expect(config.statePath).toBe(path.join(home, "state.json"));
    expect(config.browser).toEqual({
      engine: "firefox",
      executablePath: null,
      profileDir: path.join(home, "firefox-profile"),
    });
  });

  it("loads browser config, env overrides and per-engine profile dirs", () => {
    const home = makeTempDir();
    writeConfigFile(home, {
      browser: { engine: "chrome", executablePath: "/opt/custom/chrome" },
    });
    const fromFile = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(fromFile.browser.engine).toBe("chrome");
    expect(fromFile.browser.executablePath).toBe("/opt/custom/chrome");
    expect(fromFile.browser.profileDir).toBe(path.join(home, "chrome-profile"));

    const fromEnv = loadConfig({
      env: {
        JOB_AGENT_BROWSER: "brave",
        JOB_AGENT_BROWSER_EXECUTABLE_PATH: "/usr/bin/brave",
      },
      homeDir: home,
      skipEnvFile: true,
    });
    expect(fromEnv.browser.engine).toBe("brave");
    expect(fromEnv.browser.executablePath).toBe("/usr/bin/brave");
    expect(fromEnv.browser.profileDir).toBe(path.join(home, "brave-profile"));
    expect(() =>
      loadConfig({ env: { JOB_AGENT_BROWSER: "safari" }, homeDir: home, skipEnvFile: true }),
    ).toThrow(ConfigError);
  });

  it("accepts empty browser.executablePath in config.json and normalizes it to null", () => {
    const home = makeTempDir();
    fs.writeFileSync(
      path.join(home, "config.json"),
      JSON.stringify({ browser: { engine: "chrome", executablePath: "" } }),
    );
    const empty = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(empty.browser.engine).toBe("chrome");
    expect(empty.browser.executablePath).toBeNull();

    fs.writeFileSync(
      path.join(home, "config.json"),
      JSON.stringify({ browser: { engine: "chrome", executablePath: "   " } }),
    );
    const whitespace = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(whitespace.browser.executablePath).toBeNull();
  });

  it("loads config.json and lets JOB_AGENT_* env override it", () => {
    const home = makeTempDir();
    fs.writeFileSync(
      path.join(home, "config.json"),
      JSON.stringify({
        maxApplicationsPerHour: 3,
        autoSubmit: true,
        llm: { baseUrl: "https://llm.example/v1", model: "file-model", matchModel: "file-match" },
      }),
    );
    const fromFile = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(fromFile.maxApplicationsPerHour).toBe(3);
    expect(fromFile.autoSubmit).toBe(true);
    expect(fromFile.llm.model).toBe("file-model");
    expect(fromFile.llm.matchModel).toBe("file-match");

    const fromEnv = loadConfig({
      env: {
        JOB_AGENT_MAX_APPLICATIONS_PER_HOUR: "7",
        JOB_AGENT_AUTO_SUBMIT: "0",
        JOB_AGENT_LLM_API_KEY: "sk-test-secret-key",
        JOB_AGENT_LLM_MODEL: "env-model",
        JOB_AGENT_DRY_RUN: "yes",
      },
      homeDir: home,
      skipEnvFile: true,
    });
    expect(fromEnv.maxApplicationsPerHour).toBe(7);
    expect(fromEnv.autoSubmit).toBe(false);
    expect(fromEnv.dryRun).toBe(true);
    expect(fromEnv.llm.model).toBe("env-model");
    expect(fromEnv.llm.apiKey).toBe("sk-test-secret-key");
    expect(fromEnv.llm.baseUrl).toBe("https://llm.example/v1");
  });

  it("parses dotenv files and does not overwrite existing env values", () => {
    const dir = makeTempDir();
    const file = path.join(dir, ".env");
    fs.writeFileSync(file, '# comment\nAPP_URL="https://file.example"\nexport LLM_MODEL=from-file\nEMPTY=\n');
    const parsed = parseEnvFile(file);
    expect(parsed.APP_URL).toBe("https://file.example");
    expect(parsed.LLM_MODEL).toBe("from-file");
    expect(parseEnvFile(path.join(dir, "missing.env"))).toEqual({});

    const fromFile = loadConfig({ env: {}, homeDir: makeTempDir(), envFiles: [file] });
    expect(fromFile.siteUrl).toBe("https://file.example");

    const env: NodeJS.ProcessEnv = { JOB_AGENT_SITE_URL: "https://existing.example" };
    const config = loadConfig({ env, homeDir: makeTempDir(), envFiles: [file] });
    expect(config.siteUrl).toBe("https://existing.example");
  });

  it("reads the encrypted llm_api_key secret after config.json and lets JOB_AGENT_LLM_API_KEY override it", () => {
    const home = makeTempDir();
    const secrets = new SecretStore(path.join(home, "secrets.json"), path.join(home, "secret.key"));
    secrets.set("llm_api_key", "sk-from-encrypted-secret");
    const config = loadConfig({ env: {}, homeDir: home, skipEnvFile: false });
    expect(config.llm.apiKey).toBe("sk-from-encrypted-secret");
    expect(fs.readFileSync(path.join(home, "secrets.json"), "utf8")).not.toContain("sk-from-encrypted-secret");

    // JOB_AGENT_LLM_API_KEY still overrides the stored secret.
    const overridden = loadConfig({
      env: { JOB_AGENT_LLM_API_KEY: "sk-env-wins" },
      homeDir: home,
      skipEnvFile: true,
    });
    expect(overridden.llm.apiKey).toBe("sk-env-wins");
  });

  it("ignores website LLM credentials from project env files and ambient LLM_* variables", () => {
    const dir = makeTempDir();
    const envFile = path.join(dir, ".env");
    fs.writeFileSync(
      envFile,
      [
        'APP_URL="https://site.example"',
        "LLM_API_KEY=sk-website-key",
        "LLM_BASE_URL=https://website-llm.example/v1",
        "LLM_MODEL=website-model",
      ].join("\n"),
    );
    const config = loadConfig({
      env: {
        LLM_API_KEY: "sk-ambient-key",
        LLM_BASE_URL: "https://ambient-llm.example/v1",
        LLM_MODEL: "ambient-model",
      },
      envFiles: [envFile],
      homeDir: makeTempDir(),
    });
    expect(config.siteUrl).toBe("https://site.example");
    expect(config.llm.apiKey).toBeNull();
    expect(config.llm.baseUrl).toBe("https://api.openai.com/v1");
    expect(config.llm.model).toBe("gpt-4o-mini");
  });

  it("uses only tool-scoped LLM settings from UI secret, config.json or JOB_AGENT_* env", () => {
    const home = makeTempDir();
    const envFile = path.join(makeTempDir(), ".env");
    fs.writeFileSync(
      envFile,
      "LLM_API_KEY=sk-website-key\nLLM_BASE_URL=https://website-llm.example/v1\nLLM_MODEL=website-model\n",
    );
    const secrets = new SecretStore(path.join(home, "secrets.json"), path.join(home, "secret.key"));
    secrets.set("llm_api_key", "sk-user-ui-key");

    const fromUi = loadConfig({ env: {}, envFiles: [envFile], homeDir: home });
    expect(fromUi.llm.apiKey).toBe("sk-user-ui-key");
    expect(fromUi.llm.baseUrl).toBe("https://api.openai.com/v1");
    expect(fromUi.llm.model).toBe("gpt-4o-mini");

    writeConfigFile(home, {
      llm: { baseUrl: "https://user-llm.example/v1", model: "user-model", matchModel: "user-match" },
    });
    const withUserConfig = loadConfig({ env: {}, envFiles: [envFile], homeDir: home });
    expect(withUserConfig.llm.apiKey).toBe("sk-user-ui-key");
    expect(withUserConfig.llm.baseUrl).toBe("https://user-llm.example/v1");
    expect(withUserConfig.llm.model).toBe("user-model");
    expect(withUserConfig.llm.matchModel).toBe("user-match");

    const fromEnv = loadConfig({
      env: {
        JOB_AGENT_LLM_API_KEY: "sk-user-env-key",
        JOB_AGENT_LLM_BASE_URL: "https://env-llm.example/v1",
        JOB_AGENT_LLM_MODEL: "env-model",
      },
      envFiles: [envFile],
      homeDir: home,
    });
    expect(fromEnv.llm.apiKey).toBe("sk-user-env-key");
    expect(fromEnv.llm.baseUrl).toBe("https://env-llm.example/v1");
    expect(fromEnv.llm.model).toBe("env-model");
  });

  it("resolves built-in provider presets and their API formats", () => {
    const openai = loadConfig({ env: {}, homeDir: makeTempDir(), skipEnvFile: true });
    expect(openai.llm.provider).toBe("openai");
    expect(openai.llm.apiFormat).toBe("openai");
    expect(openai.llm.baseUrl).toBe("https://api.openai.com/v1");
    expect(openai.llm.model).toBe("gpt-4o-mini");

    const anthropic = loadConfig({
      env: { JOB_AGENT_LLM_PROVIDER: "anthropic" },
      homeDir: makeTempDir(),
      skipEnvFile: true,
    });
    expect(anthropic.llm.provider).toBe("anthropic");
    expect(anthropic.llm.apiFormat).toBe("anthropic");
    expect(anthropic.llm.baseUrl).toBe("https://api.anthropic.com");
    expect(anthropic.llm.model).toBe("claude-sonnet-4-5");

    const google = loadConfig({
      env: { JOB_AGENT_LLM_PROVIDER: "google" },
      homeDir: makeTempDir(),
      skipEnvFile: true,
    });
    expect(google.llm.provider).toBe("google");
    expect(google.llm.apiFormat).toBe("openai");
    expect(google.llm.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(google.llm.model).toBe("gemini-2.5-flash");

    const anthropicModel = loadConfig({
      env: { JOB_AGENT_LLM_PROVIDER: "anthropic", JOB_AGENT_LLM_MODEL: "claude-custom" },
      homeDir: makeTempDir(),
      skipEnvFile: true,
    });
    expect(anthropicModel.llm.model).toBe("claude-custom");
    expect(anthropicModel.llm.matchModel).toBe("claude-custom");
  });

  it("requires a base URL for custom providers and supports OpenAI/Anthropic compatible formats", () => {
    expect(() =>
      loadConfig({ env: { JOB_AGENT_LLM_PROVIDER: "custom" }, homeDir: makeTempDir(), skipEnvFile: true }),
    ).toThrow(/base url/i);

    const customOpenAi = loadConfig({
      env: {
        JOB_AGENT_LLM_PROVIDER: "custom",
        JOB_AGENT_LLM_API_FORMAT: "openai",
        JOB_AGENT_LLM_BASE_URL: "https://custom-llm.example/v1",
      },
      homeDir: makeTempDir(),
      skipEnvFile: true,
    });
    expect(customOpenAi.llm.provider).toBe("custom");
    expect(customOpenAi.llm.apiFormat).toBe("openai");
    expect(customOpenAi.llm.baseUrl).toBe("https://custom-llm.example/v1");
    expect(customOpenAi.llm.model).toBe("gpt-4o-mini");

    const customAnthropic = loadConfig({
      env: {
        JOB_AGENT_LLM_PROVIDER: "custom",
        JOB_AGENT_LLM_API_FORMAT: "anthropic",
        JOB_AGENT_LLM_BASE_URL: "https://anthropic-proxy.example",
      },
      homeDir: makeTempDir(),
      skipEnvFile: true,
    });
    expect(customAnthropic.llm.provider).toBe("custom");
    expect(customAnthropic.llm.apiFormat).toBe("anthropic");
    expect(customAnthropic.llm.baseUrl).toBe("https://anthropic-proxy.example");
    expect(customAnthropic.llm.model).toBe("claude-sonnet-4-5");

    const home = makeTempDir();
    writeConfigFile(home, {
      llm: {
        provider: "custom",
        apiFormat: "anthropic",
        baseUrl: "https://file-proxy.example/v1",
        model: "file-model",
      },
    });
    const fromFile = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(fromFile.llm).toMatchObject({
      provider: "custom",
      apiFormat: "anthropic",
      baseUrl: "https://file-proxy.example/v1",
      model: "file-model",
    });
  });

  it("rejects unknown providers, API formats and invalid custom base URLs", () => {
    expect(() =>
      loadConfig({ env: { JOB_AGENT_LLM_PROVIDER: "meta" }, homeDir: makeTempDir(), skipEnvFile: true }),
    ).toThrow(/JOB_AGENT_LLM_PROVIDER/);
    expect(() =>
      loadConfig({
        env: {
          JOB_AGENT_LLM_PROVIDER: "custom",
          JOB_AGENT_LLM_BASE_URL: "https://custom.example/v1",
          JOB_AGENT_LLM_API_FORMAT: "gemini",
        },
        homeDir: makeTempDir(),
        skipEnvFile: true,
      }),
    ).toThrow(/JOB_AGENT_LLM_API_FORMAT/);
    expect(() =>
      loadConfig({
        env: { JOB_AGENT_LLM_PROVIDER: "custom", JOB_AGENT_LLM_BASE_URL: "not-a-url" },
        homeDir: makeTempDir(),
        skipEnvFile: true,
      }),
    ).toThrow(/base url/i);
  });

  it("writes validated config.json with owner-only permissions", () => {
    const home = makeTempDir();
    writeConfigFile(home, {
      siteUrl: "https://llm.example",
      dryRun: true,
      llm: { model: "custom-model", baseUrl: "https://llm.example/v1" },
    });
    const config = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(config.siteUrl).toBe("https://llm.example");
    expect(config.dryRun).toBe(true);
    expect(config.llm.model).toBe("custom-model");
    expect(fs.statSync(path.join(home, "config.json")).mode & 0o777).toBe(0o600);
    expect(() => writeConfigFile(home, { siteUrl: "not-a-url" })).toThrow();
  });

  it("resolves siteUrl priority and sync settings", () => {
    const home = makeTempDir();
    const envFile = path.join(makeTempDir(), ".env");
    fs.writeFileSync(envFile, "APP_URL=https://from-file.example\n");
    const base = loadConfig({ env: {}, homeDir: home, envFiles: [envFile] });
    expect(base.siteUrl).toBe("https://from-file.example");
    expect(base.syncDir).toBe(path.join(home, "sync"));
    expect(base.syncObjectsDir).toBe(path.join(home, "sync", "objects"));
    expect(base.syncTtlMinutes).toBe(15);
    writeConfigFile(home, { siteUrl: "https://from-config.example", syncTtlMinutes: 30 });
    expect(loadConfig({ env: {}, homeDir: home, envFiles: [envFile] }).siteUrl).toBe("https://from-config.example");
    expect(loadConfig({ env: { JOB_AGENT_SITE_URL: "https://from-env.example" }, homeDir: home, envFiles: [envFile] }).siteUrl).toBe("https://from-env.example");
    expect(() => loadConfig({ env: { JOB_AGENT_SITE_URL: "ftp://bad" }, homeDir: home, skipEnvFile: true })).toThrow();
  });

  it("tolerates legacy v1.1.0 config keys on load but still rejects unknown keys", () => {
    const home = makeTempDir();
    fs.writeFileSync(
      path.join(home, "config.json"),
      JSON.stringify({
        ownerEmail: "legacy@example.com",
        ownerId: "11111111-1111-4111-8111-111111111111",
        databaseUrl: "postgresql://legacy",
        objectStorageRoot: "/tmp/legacy",
        owner: { email: "legacy@example.com" },
        siteUrl: "https://legacy.example",
        maxApplicationsPerHour: 4,
      }),
    );
    const loaded = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    expect(loaded.siteUrl).toBe("https://legacy.example");
    expect(loaded.maxApplicationsPerHour).toBe(4);
    expect("ownerEmail" in loaded).toBe(false);
    expect("ownerId" in loaded).toBe(false);

    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ siteUrl: "https://ok.example", tirpo: true }));
    expect(() => loadConfig({ env: {}, homeDir: home, skipEnvFile: true })).toThrow(/Invalid/);
  });

  it("rejects invalid numbers and creates private home dirs", () => {
    expect(() =>
      loadConfig({
        env: { JOB_AGENT_MAX_FORM_STEPS: "abc" },
        homeDir: makeTempDir(),
        skipEnvFile: true,
      }),
    ).toThrow(/positive integer/i);
    expect(() =>
      loadConfig({
        env: { JOB_AGENT_SYNC_TTL_MINUTES: "0" },
        homeDir: makeTempDir(),
        skipEnvFile: true,
      }),
    ).toThrow(/positive integer/i);

    const home = makeTempDir();
    const config = loadConfig({ env: {}, homeDir: home, skipEnvFile: true });
    ensureHomeDirs(config);
    expect(fs.statSync(config.proofsDir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(config.cvDir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(config.syncDir).mode & 0o777).toBe(0o700);
  });
});
