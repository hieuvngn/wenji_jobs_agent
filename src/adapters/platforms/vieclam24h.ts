import type { PlatformAdapter } from "../types";

export const adapterVieclam24h: PlatformAdapter = {
  id: "vieclam24h",
  label: "Vieclam24h",
  sources: ["vieclam24h"],
  hosts: ["vieclam24h.vn"],
  loginUrl: "https://vieclam24h.vn/",
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: page has 'Ứng tuyển ngay' button and reCAPTCHA iframe; clicking showed a phone/apply widget requiring account flow. Flow after login is unverified.",
  guidance: `Click "Ứng tuyển ngay" once. This site commonly requires a candidate account (Đăng ký/Đăng nhập) and embeds reCAPTCHA. If a login form, password field, or sign-in prompt appears, call finish_form with status blocked and blocked_by login. Do not sign in or register.
If a CAPTCHA/verification challenge appears, call finish_form blocked with blocked_by captcha; never interact with it. If an application form is shown (e.g. for a signed-in session), fill required fields, upload the CV PDF if asked, and report the final submit control without clicking it.`,
};
