import type { PlatformAdapter } from "../types";

export const adapterItviec: PlatformAdapter = {
  id: "itviec",
  label: "ITviec",
  sources: ["itviec"],
  hosts: ["itviec.com"],
  loginUrl: "https://itviec.com/sign_in",
  loginUrlPatterns: [/\/sign_in/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: 'Apply now' links to /sign_in?applying=true&job=<slug>. Flow after login is unverified.",
  guidance: `The "Apply now" link points to /sign_in?applying=true&job=... . If you land on /sign_in or any login page, call finish_form with status blocked and blocked_by login. Do not sign in or register; do not use the feedback form at the bottom of the page.
After a manual login, click "Apply now" and complete the application flow (it may open an on-site form or redirect to the employer's form). Fill required fields, upload the CV PDF if asked, and report the final submit control without clicking it. If a captcha or verification challenge appears, stop with blocked_by captcha.`,
};
