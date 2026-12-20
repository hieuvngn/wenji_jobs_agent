#!/usr/bin/env node
/**
 * Creates desktop/menu launchers for the Personal AI Job Application Tool UI.
 * Usage: node bin/install-desktop.mjs [--no-desktop-file]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(pkgRoot, "bin", "job-agent.mjs");
const icon = path.join(pkgRoot, "web", "favicon.svg");
const node = process.execPath;

function desktopEntry(name, comment) {
  const exec = `${node} ${cli} ui`;
  return `[Desktop Entry]
Type=Application
Version=1.0
Name=${name}
Comment=${comment}
Exec=${exec}
Icon=${icon}
Terminal=false
Categories=Utility;Office;
StartupNotify=true
`;
}

const appsDir = path.join(os.homedir(), ".local", "share", "applications");
fs.mkdirSync(appsDir, { recursive: true });
const appFile = path.join(appsDir, "personal-job-agent.desktop");
fs.writeFileSync(appFile, desktopEntry("Personal AI Job Application Tool", "Tìm việc và tự động ứng tuyển có xác nhận"), { mode: 0o644 });
fs.chmodSync(appFile, 0o644);
console.log(`Đã tạo lối tắt trong menu ứng dụng: ${appFile}`);

const desktopDir = path.join(os.homedir(), "Desktop");
if (fs.existsSync(desktopDir)) {
  const desktopFile = path.join(desktopDir, "personal-job-agent.desktop");
  fs.writeFileSync(desktopFile, desktopEntry("Personal AI Job Application Tool", "Tìm việc và tự động ứng tuyển có xác nhận"), { mode: 0o755 });
  fs.chmodSync(desktopFile, 0o755);
  console.log(`Đã tạo lối tắt trên Desktop: ${desktopFile}`);
}
console.log("Mở bằng biểu tượng ứng dụng hoặc gõ: job-agent ui");
