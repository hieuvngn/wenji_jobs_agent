import type { PlatformAdapter } from "../types";

export const adapterGeneric: PlatformAdapter = {
  id: "generic",
  label: "Generic job site",
  sources: [],
  hosts: [],
  supportLevel: "generic",
  requiresLogin: "unknown",
  verification: "generic-unverified",
  notes: "Fallback adapter for hosts without a specific adapter or ATS plugin.",
  guidance: `No site-specific adapter exists for this page. Read the page carefully with browser_snapshot before acting.
If an application form is already visible, fill required fields and upload the prepared CV PDF. If there is an "Apply" / "Ứng tuyển" / "Nộp đơn" link or button that reveals the form, click it once and read the next page.
If the site requires signing in, creating an account or entering a password, or sends you to a login URL, call finish_form with status blocked and blocked_by login. Do not authenticate.
If a captcha, OTP/MFA, or human-verification challenge appears, call finish_form blocked with blocked_by captcha or login; never solve or bypass it. Never leave this site to search elsewhere; if the posting is closed, report blocked_by closed.`,
};
