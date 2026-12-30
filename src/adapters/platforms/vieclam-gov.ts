import type { PlatformAdapter } from "../types";

export const adapterVieclamGov: PlatformAdapter = {
  id: "vieclam-gov",
  label: "Vieclam.gov.vn — Sàn GDVL Quốc gia",
  sources: ["vieclam-gov"],
  hosts: ["vieclam.gov.vn"],
  loginUrl: "https://vieclam.gov.vn/personal-login",
  loginUrlPatterns: [/\/personal-login(?:[?#/]|$)/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-30 (headless Chromium on job id 691018): the React SPA detail page's 'Ứng tuyển' button redirects to /personal-login?returnUrl=<job> showing Số CCCD (national ID) and Mật khẩu. No public application form; the anonymous JSON API only powers search.",
  guidance: `This is the national public employment service portal (Sàn giao dịch việc làm Quốc gia). Clicking "Ứng tuyển" redirects to /personal-login?returnUrl=... with Số CCCD (national ID number) and Mật khẩu fields. Never type a CCCD/ID number, password, or OTP, and never register. Call finish_form with status blocked and blocked_by login so the user signs in manually in the same browser profile.
After a manual login, follow the site's own application steps and fill only ordinary contact/cover fields from the candidate profile. If the posting is closed ("Đã tuyển"/"Hết hạn"), finish blocked_by closed. If a captcha appears, finish blocked_by captcha.`,
};
