import type { PlatformAdapter } from "../types";

export const adapterFreehire: PlatformAdapter = {
  id: "freehire",
  label: "Freehire (redirect to employer ATS)",
  sources: ["freehire"],
  hosts: ["freehire.me"],
  supportLevel: "D",
  requiresLogin: "unknown",
  verification: "redirect-unverified",
  notes: "Freehire canonical links are /api/v1/go/<slug> redirects to an external ATS. The redirect endpoint reset connections from the audit environment on 2026-12-18; ATS plugins were ported from AIHawk and verified there, not re-verified end-to-end here.",
  guidance: `This link redirects to the employer's own application page (an ATS such as Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday...). Wait for the redirect, then inspect the page.
If you land on a job description page with an "Apply" / "Apply for this job" button, click it to reach the form. Follow the ATS-specific guidance if provided; otherwise use the generic rules.
If the page requires signing in, creating an account or a password, call finish_form blocked with blocked_by login. Never authenticate. If a captcha or human verification challenge appears, stop with blocked_by captcha.`,
};
