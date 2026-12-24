import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ConfigError } from "./errors";
import { atomicWriteFile, SecretStore } from "./store/secrets";
import {
  BROWSER_ENGINES,
  LLM_API_FORMATS,
  LLM_PROVIDERS,
  type BrowserEngine,
  type LlmApiFormat,
  type LlmProvider,
  type RuntimeConfig,
} from "./types";

const DEFAULT_MAX_PER_HOUR = 5;
const DEFAULT_MAX_PER_DAY = 20;
const DEFAULT_MAX_STEPS = 80;
const DEFAULT_DELAY_BETWEEN_JOBS_MS = 2000;
const DEFAULT_LLM_TIMEOUT_MS = 180_000;
const DEFAULT_SYNC_TTL_MINUTES = 15;

export type LlmProviderPreset = {
  id: LlmProvider;
  label: string;
  baseUrl: string;
  apiFormat: LlmApiFormat;
  defaultModel: string;
};

export type LlmApiFormatPreset = {
  id: LlmApiFormat;
  label: string;
  defaultModel: string;
};

export const LLM_PROVIDER_PRESETS: readonly LlmProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiFormat: "openai",
    defaultModel: "gpt-4o-mini",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    apiFormat: "anthropic",
    defaultModel: "claude-sonnet-4-5",
  },
  {
    id: "google",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiFormat: "openai",
    defaultModel: "gemini-2.5-flash",
  },
  {
    id: "custom",
    label: "Custom provider",
    baseUrl: "",
    apiFormat: "openai",
    defaultModel: "gpt-4o-mini",
  },
];

export const LLM_API_FORMAT_PRESETS: readonly LlmApiFormatPreset[] = [
  { id: "openai", label: "OpenAI Compatible", defaultModel: "gpt-4o-mini" },
  { id: "anthropic", label: "Anthropic Compatible", defaultModel: "claude-sonnet-4-5" },
];

const PROJECT_ENV_KEYS = ["APP_URL"] as const;

const configFileSchema = z
  .object({
    siteUrl: z.url().optional(),
    browser: z
      .object({
        engine: z.enum(BROWSER_ENGINES).optional(),
        executablePath: z.string().optional(),
      })
      .strict()
      .optional(),
    syncTtlMinutes: z.number().int().positive().optional(),
    llm: z
      .object({
        provider: z.enum(LLM_PROVIDERS).optional(),
        apiFormat: z.enum(LLM_API_FORMATS).optional(),
        baseUrl: z.url().optional(),
        apiKey: z.string().min(1).optional(),
        model: z.string().min(1).optional(),
        matchModel: z.string().min(1).optional(),
        timeoutMs: z.number().int().positive().optional(),
      })
      .optional(),
    maxApplicationsPerHour: z.number().int().positive().optional(),
    maxApplicationsPerDay: z.number().int().positive().optional(),
    maxFormSteps: z.number().int().positive().optional(),
    autoSubmit: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    delayBetweenJobsMs: z.number().int().nonnegative().optional(),
  })
  .strict();

export type ConfigFile = z.infer<typeof configFileSchema>;

export type ConfigOverrides = {
  homeDir?: string;
  siteUrl?: string;
  browserEngine?: BrowserEngine;
  browserExecutablePath?: string;
  dryRun?: boolean;
  autoSubmit?: boolean;
  maxApplicationsPerHour?: number;
  maxApplicationsPerDay?: number;
  maxFormSteps?: number;
  skipEnvFile?: boolean;
  envFiles?: string[];
  env?: NodeJS.ProcessEnv;
};

/** Parse a dotenv-style file into a key/value map. Missing files return an empty map. */
export function parseEnvFile(filePath: string): Record<string, string> {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return {};
  }
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function isPackagedRuntime(): boolean {
  return process.env.JOB_AGENT_PACKAGED?.trim() === "1";
}

export function packageRoot(): string {
  const override = process.env.JOB_AGENT_APP_ROOT?.trim();
  if (override) return path.resolve(override);
  // src/config.ts (dev) hoặc dist/cli.js (bundle) -> thư mục job-agent
  return path.resolve(import.meta.dirname, "..");
}

export function repoRoot(): string {
  const override = process.env.JOB_AGENT_APP_ROOT?.trim();
  if (override) {
    return isPackagedRuntime() ? path.resolve(override) : path.dirname(path.resolve(override));
  }
  return path.resolve(import.meta.dirname, "../..");
}

function parsePositiveInt(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ConfigError(`${name} must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

function parseNonNegativeInt(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new ConfigError(`${name} must be a non-negative integer, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

function parseEnumValue<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  name: string,
): T | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const normalized = value.trim().toLowerCase();
  if (!(allowed as readonly string[]).includes(normalized)) {
    throw new ConfigError(`${name} must be one of: ${allowed.join(", ")} (got ${JSON.stringify(value)})`);
  }
  return normalized as T;
}

export function normalizeHttpUrl(value: string, name: string): string {
  const trimmed = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConfigError(`${name} must be a valid http(s) URL, got ${JSON.stringify(value)}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ConfigError(`${name} must be a valid http(s) URL, got ${JSON.stringify(value)}`);
  }
  return trimmed;
}

function defaultLlmModel(provider: LlmProvider, apiFormat: LlmApiFormat): string {
  if (provider === "google") return "gemini-2.5-flash";
  if (provider === "anthropic" || apiFormat === "anthropic") return "claude-sonnet-4-5";
  return "gpt-4o-mini";
}

function parseBool(value: string | undefined): boolean | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return undefined;
}

const LEGACY_CONFIG_KEYS = ["ownerEmail", "ownerId", "databaseUrl", "objectStorageRoot", "owner"] as const;

export function readConfigFile(homeDir: string): ConfigFile {
  const configPath = path.join(homeDir, "config.json");
  if (!fs.existsSync(configPath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new ConfigError(`Cannot parse ${configPath}: ${(error as Error).message}`);
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const record = { ...(parsed as Record<string, unknown>) };
    for (const key of LEGACY_CONFIG_KEYS) delete record[key];
    parsed = record;
  }
  const result = configFileSchema.safeParse(parsed);
  if (!result.success) {
    throw new ConfigError(
      `Invalid ${configPath}: ${result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`,
    );
  }
  return result.data;
}

/** Validate and persist config.json with owner-only permissions. */
export function writeConfigFile(homeDir: string, config: ConfigFile): void {
  const parsed = configFileSchema.parse(config);
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  atomicWriteFile(path.join(homeDir, "config.json"), `${JSON.stringify(parsed, null, 2)}\n`, 0o600);
}

/**
 * Load tool configuration from environment, optional config.json in the tool
 * home, encrypted secrets, and the project's .env (only APP_URL; the
 * website's LLM_* settings are never used).
 * Precedence for tool values: CLI overrides > JOB_AGENT_* env > config.json >
 * encrypted `llm_api_key` secret > defaults.
 */
export function loadConfig(overrides: ConfigOverrides = {}): RuntimeConfig {
  const pkgRoot = packageRoot();
  const root = repoRoot();
  const env: NodeJS.ProcessEnv = overrides.env ?? process.env;
  const fileEnv: Record<string, string> = {};

  if (!overrides.skipEnvFile && !isPackagedRuntime()) {
    // job-agent/.env wins over repository .env for keys not already present.
    const envFiles = overrides.envFiles ?? [path.join(pkgRoot, ".env"), path.join(root, ".env")];
    for (const file of envFiles) {
      const parsed = parseEnvFile(file);
      for (const key of PROJECT_ENV_KEYS) {
        if (fileEnv[key] === undefined && parsed[key] !== undefined) {
          fileEnv[key] = parsed[key];
        }
      }
    }
  }

  const homeDir = path.resolve(
    overrides.homeDir ?? env.JOB_AGENT_HOME ?? path.join(os.homedir(), ".personal-job-agent"),
  );
  const fileConfig = readConfigFile(homeDir);

  // Fallback so the desktop UI can store the LLM key encrypted instead of in config.json.
  let secretLlmKey: string | null = null;
  try {
    const secretsPath = path.join(homeDir, "secrets.json");
    if (fs.existsSync(secretsPath)) {
      secretLlmKey = new SecretStore(secretsPath, path.join(homeDir, "secret.key")).get("llm_api_key");
    }
  } catch {
    secretLlmKey = null;
  }

  const llmProvider: LlmProvider =
    parseEnumValue(env.JOB_AGENT_LLM_PROVIDER, LLM_PROVIDERS, "JOB_AGENT_LLM_PROVIDER") ??
    fileConfig.llm?.provider ??
    "openai";
  const providerPreset = LLM_PROVIDER_PRESETS.find((item) => item.id === llmProvider)!;
  const configuredApiFormat =
    parseEnumValue(env.JOB_AGENT_LLM_API_FORMAT, LLM_API_FORMATS, "JOB_AGENT_LLM_API_FORMAT") ??
    fileConfig.llm?.apiFormat;
  const llmApiFormat: LlmApiFormat =
    llmProvider === "custom" ? configuredApiFormat ?? "openai" : providerPreset.apiFormat;
  const configuredBaseUrl =
    env.JOB_AGENT_LLM_BASE_URL?.trim() || fileConfig.llm?.baseUrl?.trim() || "";
  if (llmProvider === "custom" && !configuredBaseUrl) {
    throw new ConfigError(
      "Custom LLM provider requires a base URL (set JOB_AGENT_LLM_BASE_URL, llm.baseUrl in config.json, or Base URL in Settings).",
    );
  }
  const llmBaseUrl = normalizeHttpUrl(
    llmProvider === "custom" ? configuredBaseUrl : configuredBaseUrl || providerPreset.baseUrl,
    "LLM base URL",
  );
  const llmEnvKey =
    env.JOB_AGENT_LLM_API_KEY ??
    fileConfig.llm?.apiKey ??
    secretLlmKey ??
    null;
  const llmModel =
    env.JOB_AGENT_LLM_MODEL ??
    fileConfig.llm?.model ??
    defaultLlmModel(llmProvider, llmApiFormat);
  const matchModel = env.JOB_AGENT_MATCH_MODEL ?? fileConfig.llm?.matchModel ?? llmModel;
  const timeoutMs =
    parsePositiveInt(env.JOB_AGENT_LLM_TIMEOUT_MS, "JOB_AGENT_LLM_TIMEOUT_MS") ??
    fileConfig.llm?.timeoutMs ??
    DEFAULT_LLM_TIMEOUT_MS;

  const maxApplicationsPerHour =
    overrides.maxApplicationsPerHour ??
    parsePositiveInt(env.JOB_AGENT_MAX_APPLICATIONS_PER_HOUR, "JOB_AGENT_MAX_APPLICATIONS_PER_HOUR") ??
    fileConfig.maxApplicationsPerHour ??
    DEFAULT_MAX_PER_HOUR;
  const maxApplicationsPerDay =
    overrides.maxApplicationsPerDay ??
    parsePositiveInt(env.JOB_AGENT_MAX_APPLICATIONS_PER_DAY, "JOB_AGENT_MAX_APPLICATIONS_PER_DAY") ??
    fileConfig.maxApplicationsPerDay ??
    DEFAULT_MAX_PER_DAY;
  const maxFormSteps =
    overrides.maxFormSteps ??
    parsePositiveInt(env.JOB_AGENT_MAX_FORM_STEPS, "JOB_AGENT_MAX_FORM_STEPS") ??
    fileConfig.maxFormSteps ??
    DEFAULT_MAX_STEPS;

  const envAutoSubmit = parseBool(env.JOB_AGENT_AUTO_SUBMIT);
  const autoSubmit = overrides.autoSubmit ?? envAutoSubmit ?? fileConfig.autoSubmit ?? false;
  const envDryRun = parseBool(env.JOB_AGENT_DRY_RUN);
  const dryRun = overrides.dryRun ?? envDryRun ?? fileConfig.dryRun ?? false;
  const delayBetweenJobsMs =
    parseNonNegativeInt(env.JOB_AGENT_DELAY_BETWEEN_JOBS_MS, "JOB_AGENT_DELAY_BETWEEN_JOBS_MS") ??
    fileConfig.delayBetweenJobsMs ??
    DEFAULT_DELAY_BETWEEN_JOBS_MS;

  const siteUrl = normalizeHttpUrl(
    overrides.siteUrl ?? env.JOB_AGENT_SITE_URL ?? fileConfig.siteUrl ?? fileEnv.APP_URL ?? "http://localhost:3000",
    "siteUrl",
  );
  const syncTtlMinutes =
    parsePositiveInt(env.JOB_AGENT_SYNC_TTL_MINUTES, "JOB_AGENT_SYNC_TTL_MINUTES") ??
    fileConfig.syncTtlMinutes ??
    DEFAULT_SYNC_TTL_MINUTES;
  const syncDir = path.join(homeDir, "sync");
  const syncObjectsDir = path.join(syncDir, "objects");
  const browserEngine: BrowserEngine =
    overrides.browserEngine ??
    parseEnumValue(env.JOB_AGENT_BROWSER, BROWSER_ENGINES, "JOB_AGENT_BROWSER") ??
    fileConfig.browser?.engine ??
    "firefox";
  const browserExecutablePath =
    overrides.browserExecutablePath?.trim() ||
    env.JOB_AGENT_BROWSER_EXECUTABLE_PATH?.trim() ||
    fileConfig.browser?.executablePath?.trim() ||
    null;
  const browserProfile = browserProfileDir(homeDir, browserEngine);

  return {
    repoRoot: root,
    packageRoot: pkgRoot,
    homeDir,
    statePath: path.join(homeDir, "state.json"),
    answersPath: path.join(homeDir, "answers.json"),
    secretsPath: path.join(homeDir, "secrets.json"),
    secretKeyPath: path.join(homeDir, "secret.key"),
    browser: {
      engine: browserEngine,
      executablePath: browserExecutablePath,
      profileDir: browserProfile,
    },
    proofsDir: path.join(homeDir, "proofs"),
    cvDir: path.join(homeDir, "cv"),
    logsDir: path.join(homeDir, "logs"),
    siteUrl,
    syncDir,
    syncObjectsDir,
    syncTtlMinutes,
    llm: {
      provider: llmProvider,
      apiFormat: llmApiFormat,
      baseUrl: llmBaseUrl,
      apiKey: llmEnvKey,
      model: llmModel,
      matchModel,
      timeoutMs,
    },
    maxApplicationsPerHour,
    maxApplicationsPerDay,
    maxFormSteps,
    autoSubmit,
    dryRun,
    delayBetweenJobsMs,
  };
}

export function browserProfileDir(homeDir: string, engine: BrowserEngine): string {
  return path.join(homeDir, `${engine}-profile`);
}

/** Create tool home directories with owner-only permissions. */
export function ensureHomeDirs(config: RuntimeConfig): void {
  for (const dir of [
    config.homeDir,
    config.proofsDir,
    config.cvDir,
    config.logsDir,
    config.syncDir,
    config.browser.profileDir,
    path.dirname(config.statePath),
  ]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Best effort on filesystems that do not support POSIX modes.
    }
  }
}

export function hasLlmConfig(config: RuntimeConfig): boolean {
  return Boolean(config.llm.apiKey && config.llm.apiKey.trim().length > 0);
}
