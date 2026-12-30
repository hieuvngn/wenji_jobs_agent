import type { PlatformAdapter } from "../types";

export const adapterHanu: PlatformAdapter = {
  id: "hanu",
  label: "HANU Careers",
  sources: ["hanu"],
  hosts: ["hanu.vn", "fmt.hanu.edu.vn"],
  loginUrl: "https://connections.hanu.vn/",
  supportLevel: "E",
  requiresLogin: "unknown",
  manualOnly: true,
  verification: "manual-only-checked",
  notes: "Checked 2026-12-30 (HTTP + headless Chromium): hanu.vn job articles (/a/<id>/<slug>?c=7002) are announcements with no application form or apply control; the only account entry is 'ĐĂNG NHẬP' to https://connections.hanu.vn/. The FMT host fmt.hanu.edu.vn is allowlisted by the website source but currently publishes no job listings. Applications follow the contacts/instructions inside the article or HANU Connections.",
  guidance: `This university announcement board has no public application form. The tool opens the article for manual completion only; do not fill or submit anything on hanu.vn. Read the posting's contact/application instructions (email, phone, or HANU Connections at connections.hanu.vn) and follow them yourself. Do not sign in to Connections or create an account.`,
};
