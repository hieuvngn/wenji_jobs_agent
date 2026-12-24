import fs from "node:fs";
import path from "node:path";
import { AgentError } from "../errors";
import { packageRoot } from "../config";

export type AtsPlugin = {
  name: string;
  hosts: string[];
  applyPath: string;
  always: boolean;
  guidance: string;
  file: string;
};

function parseFrontmatter(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    out[key] = value;
  }
  return out;
}

export function parseAtsPlugin(file: string, text: string): AtsPlugin {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    throw new AgentError("PLUGIN_ERROR", `Plugin ${file} has no front matter.`);
  }
  const end = normalized.indexOf("\n---\n", 4);
  if (end === -1) {
    throw new AgentError("PLUGIN_ERROR", `Plugin ${file} has no closing front-matter fence.`);
  }
  const meta = parseFrontmatter(normalized.slice(4, end));
  const guidance = normalized.slice(end + 5).trim();
  if (!guidance) {
    throw new AgentError("PLUGIN_ERROR", `Plugin ${file} has no instructions.`);
  }
  const always = meta.when === "always";
  const hostsRaw = meta.hosts ?? "";
  const hosts = hostsRaw
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((item) => item.trim().replace(/^['"]|['"]$/g, "").toLowerCase())
    .filter(Boolean);
  if (!always && hosts.length === 0) {
    throw new AgentError("PLUGIN_ERROR", `Plugin ${file} needs "hosts" (or when: always).`);
  }
  if (meta.when && meta.when !== "always") {
    throw new AgentError("PLUGIN_ERROR", `Plugin ${file} has unsupported "when: ${meta.when}".`);
  }
  return {
    name: meta.name || file.replace(/\.md$/, ""),
    hosts,
    applyPath: meta.apply_path ?? "",
    always,
    guidance,
    file,
  };
}

let cached: AtsPlugin[] | null = null;

export function loadAtsPlugins(force = false): AtsPlugin[] {
  if (cached && !force) return cached;
  const dir = path.join(packageRoot(), "plugins", "ats");
  let entries: string[];
  try {
    entries = fs.readdirSync(dir).filter((name) => name.endsWith(".md"));
  } catch (error) {
    throw new AgentError("PLUGIN_ERROR", `Cannot read ATS plugin directory ${dir}: ${(error as Error).message}`);
  }
  cached = entries.sort().map((file) => parseAtsPlugin(file, fs.readFileSync(path.join(dir, file), "utf8")));
  return cached;
}

export function hostMatches(hosts: readonly string[], hostname: string): boolean {
  const host = hostname.toLowerCase();
  return hosts.some((candidate) => {
    const wanted = candidate.toLowerCase();
    return host === wanted || host.endsWith(`.${wanted}`);
  });
}

export function atsPluginForUrl(url: string): AtsPlugin | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return loadAtsPlugins().find((plugin) => !plugin.always && hostMatches(plugin.hosts, parsed.hostname)) ?? null;
}

export function universalPlugins(): AtsPlugin[] {
  return loadAtsPlugins().filter((plugin) => plugin.always);
}

/** Apply an ATS plugin's `apply_path` once, preserving query string. */
export function applyAtsPath(url: string, plugin: AtsPlugin | null): string {
  if (!plugin?.applyPath) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const current = parsed.pathname.replace(/\/+$/, "");
  const suffix = plugin.applyPath.replace(/\/+$/, "");
  if (current === suffix || current.endsWith(suffix)) return parsed.toString();
  parsed.pathname = `${current}${plugin.applyPath.startsWith("/") ? plugin.applyPath : `/${plugin.applyPath}`}`;
  return parsed.toString();
}
