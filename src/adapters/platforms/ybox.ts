import type { PlatformAdapter } from "../types";

export const adapterYbox: PlatformAdapter = {
  id: "ybox",
  label: "Ybox",
  sources: ["ybox"],
  hosts: ["ybox.vn"],
  loginUrl: "https://ybox.vn/authentication/sign-in",
  supportLevel: "E",
  requiresLogin: false,
  manualOnly: true,
  verification: "manual-only-checked",
  notes: "Checked 2026-12-18: job detail page has no public application form; it shows login and contact controls. Tool provides manual-assisted opening only.",
  guidance: `This site has no public application form detected. The tool will not auto-fill it; the browser is opened for manual completion. Use "job-agent open <jobRef>" and follow the posting's contact/application instructions yourself. Do not use the search form.`,
};
