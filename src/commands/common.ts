import readline from "node:readline/promises";
import { ensureHomeDirs, hasLlmConfig, loadConfig, type ConfigOverrides } from "../config";
import { ConfigError } from "../errors";
import type { PlatformGateway } from "../integration/gateway";
import { SnapshotGateway } from "../integration/snapshot-gateway";
import { localProfilePath } from "../store/local-profile";
import { createLlmClientFromConfig, type LlmClient } from "../matching/llm";
import { createRedactor, SecretStore, type Redactor } from "../store/secrets";
import { StateStore } from "../store/state-store";
import type { RuntimeConfig } from "../types";

export type ParsedFlags = Record<string, string | boolean>;

export type FlagSpec = {
  values?: string[];
  booleans?: string[];
};

/** Minimal POSIX-style flag parser: --flag value, --flag=value, --boolean. Unknown flags fail loudly. */
export function parseCommandArgs(argv: string[], spec: FlagSpec): { positionals: string[]; flags: ParsedFlags } {
  const valueFlags = new Set(spec.values ?? []);
  const boolFlags = new Set(spec.booleans ?? []);
  const flags: ParsedFlags = {};
  const positionals: string[] = [];
  let positionalOnly = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (positionalOnly || !token.startsWith("--")) {
      if (token === "--") {
        positionalOnly = true;
        continue;
      }
      positionals.push(token);
      continue;
    }
    const body = token.slice(2);
    const eq = body.indexOf("=");
    const name = eq >= 0 ? body.slice(0, eq) : body;
    const inlineValue = eq >= 0 ? body.slice(eq + 1) : undefined;
    if (boolFlags.has(name)) {
      if (inlineValue !== undefined) {
        flags[name] = ["1", "true", "yes", "on"].includes(inlineValue.toLowerCase());
      } else {
        flags[name] = true;
      }
      continue;
    }
    if (valueFlags.has(name)) {
      const value = inlineValue ?? argv[index + 1];
      if (value === undefined || (inlineValue === undefined && value.startsWith("--"))) {
        throw new ConfigError(`Option --${name} requires a value.`);
      }
      if (inlineValue === undefined) index += 1;
      flags[name] = value;
      continue;
    }
    throw new ConfigError(`Unknown option --${name}. Run "job-agent --help" for usage.`);
  }
  return { positionals, flags };
}

export function flagString(flags: ParsedFlags, name: string): string | undefined {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

export function flagBool(flags: ParsedFlags, name: string): boolean {
  return flags[name] === true;
}

export function flagInt(flags: ParsedFlags, name: string): number | undefined {
  const raw = flagString(flags, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) throw new ConfigError(`Option --${name} must be an integer, got ${JSON.stringify(raw)}.`);
  return parsed;
}

export type CliContext = {
  config: RuntimeConfig;
  store: StateStore;
  secrets: SecretStore;
  redactor: Redactor;
  gateway: PlatformGateway;
  json: boolean;
  out: (line: string) => void;
  info: (line: string) => void;
  close: () => Promise<void>;
};

export function createCliContext(
  overrides: ConfigOverrides & { json?: boolean } = {},
): CliContext {
  const config = loadConfig(overrides);
  ensureHomeDirs(config);
  const store = new StateStore(config.statePath);
  const secrets = new SecretStore(config.secretsPath, config.secretKeyPath);
  const redactor = createRedactor([...secrets.valuesForRedaction(), config.llm.apiKey ?? ""]);
  const gateway = new SnapshotGateway(config.syncDir, localProfilePath(config.homeDir));
  const json = Boolean(overrides.json);
  return {
    config,
    store,
    secrets,
    redactor,
    gateway,
    json,
    out: (line: string) => console.log(line),
    info: (line: string) => {
      if (json) console.error(line);
      else console.log(line);
    },
    close: async () => {
      await gateway.close();
    },
  };
}

export function requireGateway(ctx: CliContext): PlatformGateway {
  return ctx.gateway;
}

export function createLlmClient(config: RuntimeConfig): LlmClient | null {
  if (!hasLlmConfig(config) || !config.llm.apiKey) return null;
  return createLlmClientFromConfig(config.llm);
}

export async function askYesNo(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

export async function waitForEnter(prompt: string): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    await rl.question(prompt);
  } finally {
    rl.close();
  }
}

export function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export function truncateText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

export function formatTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const render = (cells: string[]) => cells.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join("  ").trimEnd();
  return [render(headers), ...rows.map(render)].join("\n");
}

export function jsonOutput(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function parsePositiveIntFlag(flags: ParsedFlags, name: string, fallback: number, min = 1, max = 10_000): number {
  const value = flagInt(flags, name) ?? fallback;
  if (value < min || value > max) {
    throw new ConfigError(`Option --${name} must be between ${min} and ${max}.`);
  }
  return value;
}
