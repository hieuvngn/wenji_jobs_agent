import type { PlatformAdapter } from "../types";

export const adapterTopdev: PlatformAdapter = {
  id: "topdev",
  label: "TopDev",
  sources: ["topdev"],
  hosts: ["topdev.vn"],
  loginUrl: "https://topdev.vn/",
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: page shows 'APPLY NOW' / 'EASY APPLY' buttons; clicking 'APPLY NOW' without a session did not open a public form. Flow after login is unverified.",
  guidance: `Click "APPLY NOW" or "EASY APPLY" on the job page. If a login/sign-in prompt, password field, or redirect to login appears, call finish_form with status blocked and blocked_by login. Do not sign in or register; do not use the site search form or related-jobs links.
If the flow opens an employer application form (on-site or redirected), fill required fields and upload the CV PDF if requested. Report the final submit control without clicking it. If a captcha or verification challenge appears, stop with blocked_by captcha.`,
};
