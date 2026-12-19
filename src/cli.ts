import path from "node:path";
import { fileURLToPath } from "node:url";
import { AgentError, CancelledError, ConfigError, RateLimitError } from "./errors";
import { applyCommand, loginCommand, openCommand } from "./commands/apply";
import { accountCommand } from "./commands/account";
import { uiCommand } from "./commands/ui";
import {
  jsonOutput,
  parseCommandArgs,
  createCliContext,
  type CliContext,
} from "./commands/common";
import {
  answersCommand,
  cvPrepareCommand,
  doctorCommand,
  jobsListCommand,
  jobsShowCommand,
  platformsCommand,
  profileShowCommand,
  secretsCommand,
} from "./commands/inspect";
import {
  queueCommand,
  recommendCommand,
  selectCommand,
  skipCommand,
  statusCommand,
} from "./commands/workflow";

const HELP = `Personal AI Job Application Tool (job-agent)

Usage:
  job-agent <command> [options]

Global options (anywhere):
  --json                 Machine-readable JSON output
  --home <dir>           Tool home dir (default ~/.personal-job-agent)
  -h, --help             Show this help

Job selection & matching:
  jobs list [--query q] [--source s] [--location l] [--limit n]
  jobs show <listingId>
  profile show
  platforms
  recommend [--limit n] [--candidate-limit n] [--min-score n] [--ai | --no-ai] [--ai-limit n]
            [--query q] [--source s] [--location l]
  select <listingId...>
  skip <jobRef...> [--reason text]

Queue & application:
  queue [--status pending|processing|applied|failed|requires_action|skipped]
  status [jobRef]
  apply <jobRef...> [--dry-run] [--auto-submit] [--allow-resubmit] [--max n] [--cv file] [--doc id]
  apply --all [--dry-run] [--auto-submit] [--allow-resubmit] [--max n]
  ui [--port n] [--no-open]  Open the local desktop interface in your browser (no CLI needed)
  login <platform>       Open visible browser for manual sign-in; session kept in profile
  open <jobRef>          Manual-assisted: open the job in visible browser and wait
  account login [--no-open]  Sign in to the website with PKCE and sync your data
  account status         Show website account, sync status, and job count
  account sync           Sync jobs and profile data from the website
  account logout         Revoke the website token and clear the local sync cache

Configuration & proof:
  doctor
  cv prepare [--doc id] [--file path]
  answers [list | set <key> <value> | unset <key>]
  secrets [list | set <name> <value> | unset <name>]

Statuses: Pending | Processing | Applied | Failed | Requires Action | Skipped
Examples:
  job-agent doctor
  job-agent jobs list --source itviec --limit 10
  job-agent recommend --limit 10
  job-agent select <listingId>
  job-agent apply --all --dry-run
  job-agent apply --all            # asks for confirmation before each submit
`;

type GlobalOptions = {
  json: boolean;
  help: boolean;
  homeDir?: string;
  rest: string[];
};

function stripGlobalOptions(argv: string[]): GlobalOptions {
  const out: GlobalOptions = { json: false, help: false, rest: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === "--json") {
      out.json = true;
      continue;
    }
    if (token === "--help" || token === "-h") {
      out.help = true;
      continue;
    }
    if (token === "--home") {
      const value = argv[index + 1];
      if (!value) throw new ConfigError(`Option ${token} requires a value.`);
      out.homeDir = value;
      index += 1;
      continue;
    }
    if (token.startsWith("--home=")) {
      out.homeDir = token.slice("--home=".length);
      continue;
    }
    out.rest.push(token);
  }
  return out;
}

function requireSubcommand(value: string | undefined, usage: string): string {
  if (!value) throw new ConfigError(usage);
  return value;
}

async function dispatch(command: string, rest: string[], ctx: CliContext, globals: GlobalOptions): Promise<number> {
  switch (command) {
    case "ui": {
      const parsed = parseCommandArgs(rest, { values: ["port"], booleans: ["no-open"] });
      if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent ui [--port n] [--no-open]");
      return uiCommand(ctx, parsed.flags, {
        homeDir: globals.homeDir,
      });
    }
    case "doctor":
      parseCommandArgs(rest, {});
      return doctorCommand(ctx);
    case "platforms":
      parseCommandArgs(rest, {});
      return platformsCommand(ctx);
    case "profile": {
      const parsed = parseCommandArgs(rest, {});
      const sub = requireSubcommand(parsed.positionals[0], "Usage: job-agent profile show");
      if (sub !== "show" || parsed.positionals.length > 1) throw new ConfigError("Usage: job-agent profile show");
      return profileShowCommand(ctx);
    }
    case "jobs": {
      const sub = requireSubcommand(rest[0], "Usage: job-agent jobs list [options] | job-agent jobs show <listingId>");
      if (sub === "list") {
        const parsed = parseCommandArgs(rest.slice(1), {
          values: ["query", "source", "location", "limit"],
        });
        if (parsed.positionals.length > 1) throw new ConfigError("Usage: job-agent jobs list [options]");
        return jobsListCommand(ctx, parsed.flags);
      }
      if (sub === "show") {
        const parsed = parseCommandArgs(rest.slice(1), {});
        return jobsShowCommand(ctx, parsed.positionals);
      }
      throw new ConfigError(`Unknown jobs subcommand "${sub}". Use list or show.`);
    }
    case "recommend": {
      const parsed = parseCommandArgs(rest, {
        values: ["limit", "candidate-limit", "min-score", "ai-limit", "query", "source", "location"],
        booleans: ["ai", "no-ai"],
      });
      if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent recommend [options]");
      return recommendCommand(ctx, parsed.flags);
    }
    case "select": {
      const parsed = parseCommandArgs(rest, {});
      return selectCommand(ctx, parsed.positionals);
    }
    case "skip": {
      const parsed = parseCommandArgs(rest, { values: ["reason"] });
      return skipCommand(ctx, parsed.positionals, parsed.flags);
    }
    case "queue": {
      const parsed = parseCommandArgs(rest, { values: ["status"] });
      if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent queue [--status <status>]");
      return queueCommand(ctx, parsed.flags);
    }
    case "status": {
      const parsed = parseCommandArgs(rest, {});
      if (parsed.positionals.length > 1) throw new ConfigError("Usage: job-agent status [jobRef]");
      return statusCommand(ctx, parsed.positionals);
    }
    case "apply": {
      const parsed = parseCommandArgs(rest, {
        values: ["max", "cv", "doc"],
        booleans: ["all", "dry-run", "auto-submit", "allow-resubmit"],
      });
      return applyCommand(ctx, parsed.positionals, parsed.flags);
    }
    case "login": {
      const parsed = parseCommandArgs(rest, {});
      if (parsed.positionals.length > 1) throw new ConfigError("Usage: job-agent login <platform>");
      return loginCommand(ctx, parsed.positionals);
    }
    case "account":
      return accountCommand(ctx, rest);
    case "open": {
      const parsed = parseCommandArgs(rest, {});
      if (parsed.positionals.length > 1) throw new ConfigError("Usage: job-agent open <jobRef>");
      return openCommand(ctx, parsed.positionals);
    }
    case "cv": {
      const sub = requireSubcommand(rest[0], "Usage: job-agent cv prepare [--doc id] [--file path]");
      if (sub !== "prepare") throw new ConfigError("Usage: job-agent cv prepare [--doc id] [--file path]");
      const parsed = parseCommandArgs(rest.slice(1), { values: ["doc", "file"] });
      if (parsed.positionals.length > 0) throw new ConfigError("Usage: job-agent cv prepare [--doc id] [--file path]");
      return cvPrepareCommand(ctx, parsed.flags);
    }
    case "answers": {
      const parsed = parseCommandArgs(rest, {});
      return answersCommand(ctx, parsed.positionals);
    }
    case "secrets": {
      const parsed = parseCommandArgs(rest, {});
      return secretsCommand(ctx, parsed.positionals);
    }
    default:
      throw new ConfigError(`Unknown command "${command}". Run "job-agent --help".`);
  }
}

export async function main(argv: string[]): Promise<number> {
  let globals: GlobalOptions;
  try {
    globals = stripGlobalOptions(argv);
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    return 1;
  }
  if (globals.help || globals.rest.length === 0) {
    console.log(HELP);
    return globals.rest.length === 0 && !globals.help ? 1 : 0;
  }
  const [command, ...rest] = globals.rest;
  let ctx: CliContext | null = null;
  try {
    ctx = createCliContext({
      json: globals.json,
      homeDir: globals.homeDir,
    });
    return await dispatch(command!, rest, ctx, globals);
  } catch (error) {
    if (ctx?.json && error instanceof AgentError) {
      // Still print a machine-readable error on stdout in JSON mode.
      ctx.out(jsonOutput({ error: { code: error.code, message: error.message } }));
    }
    if (error instanceof CancelledError) {
      console.error(`Cancelled: ${error.message}`);
      return 130;
    }
    if (error instanceof RateLimitError) {
      console.error(`Rate limit: ${error.message}`);
      return 2;
    }
    if (error instanceof AgentError) {
      console.error(`Error (${error.code}): ${error.message}`);
      return 1;
    }
    console.error(`Unexpected error: ${(error as Error).stack ?? String(error)}`);
    return 1;
  } finally {
    await ctx?.close().catch(() => undefined);
  }
}

const isDirectRun =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
