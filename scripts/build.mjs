import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
fs.mkdirSync(path.join(root, "dist"), { recursive: true });

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  logLevel: "info",
  absWorkingDir: root,
  tsconfig: path.join(root, "tsconfig.json"),
  external: ["playwright", "playwright-core", "electron"],
};

await build({
  ...common,
  entryPoints: [path.join(root, "src", "cli.ts")],
  outfile: path.join(root, "dist", "cli.js"),
  banner: { js: "#!/usr/bin/env node" },
});

await build({
  ...common,
  entryPoints: [path.join(root, "src", "ui", "server.ts")],
  outfile: path.join(root, "dist", "server.js"),
});

await build({
  ...common,
  entryPoints: [path.join(root, "electron", "main.ts")],
  outfile: path.join(root, "dist", "electron", "main.js"),
});
