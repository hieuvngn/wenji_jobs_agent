import type { PlatformAdapter } from "../types";

export const adapterVieclamdongnai: PlatformAdapter = {
  id: "vieclamdongnai",
  label: "Việc làm Đồng Nai",
  sources: ["vieclamdongnai"],
  hosts: ["vieclamdongnai.com.vn"],
  supportLevel: "E",
  requiresLogin: false,
  manualOnly: true,
  verification: "manual-only-checked",
  notes: "Checked 2026-12-30: WordPress content site; each job post is an article carrying direct contact details (phone/Zalo and sometimes email, e.g. the sampled Pepsi posting) with no application form, candidate login or apply endpoint. The website source parses these articles as listings.",
  guidance: `This regional WordPress job board publishes job articles with direct contact details (phone, Zalo, sometimes email) and has no application form or login. The tool opens the posting for manual contact only; do not fill forms or register. Use the phone/Zalo/email shown in the article to apply yourself; never send messages or emails through the tool.`,
};
