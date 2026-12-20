import type { PlatformAdapter } from "../types";

export const adapterHoteljob: PlatformAdapter = {
  id: "hoteljob",
  label: "Hoteljob",
  sources: ["hoteljob"],
  hosts: ["www.hoteljob.vn", "hoteljob.vn"],
  loginUrl: "https://www.hoteljob.vn/",
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: 'Nộp hồ sơ ứng tuyển' opens a login modal posting to /dang-nhap (email/password). Flow after login is unverified.",
  guidance: `The job page has "Nộp hồ sơ ứng tuyển". Clicking it without a session opens a login modal or /dang-nhap with email/password fields. If a login form or password field appears, call finish_form with status blocked and blocked_by login. Do not sign in or register; never use the mailto-friend or comment forms.
If the user is already signed in and an application form/modal appears, fill required fields and upload the CV PDF. The final "Nộp hồ sơ" / "Gửi" control must be reported in finish_form, never clicked. If a captcha/verification appears, stop with blocked_by captcha.`,
};
