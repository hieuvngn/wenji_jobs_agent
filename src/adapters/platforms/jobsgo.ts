import type { PlatformAdapter } from "../types";

export const adapterJobsgo: PlatformAdapter = {
  id: "jobsgo",
  label: "JobsGO",
  sources: ["jobsgo"],
  hosts: ["jobsgo.vn"],
  loginUrl: "https://jobsgo.vn/",
  supportLevel: "C",
  requiresLogin: "unknown",
  verification: "anti-bot-checked",
  notes: "Checked 2026-12-18: detail page returned HTTP 403 / Cloudflare challenge to headless Chromium. Headed Firefox may pass or may show a challenge; never bypass.",
  guidance: `This site may show a 403 / Cloudflare human-verification challenge. If the page shows a challenge, verification message, or no application form because access is blocked, call finish_form with status blocked and blocked_by captcha. Never try to bypass or solve it.
If the job page loads normally, click the apply button ("Ứng tuyển" / "Apply") if the form is not visible and fill the form. If login or registration is required, call finish_form blocked with blocked_by login; never authenticate. Report the final send control without clicking it.`,
};
