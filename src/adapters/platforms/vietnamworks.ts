import type { PlatformAdapter } from "../types";

export const adapterVietnamworks: PlatformAdapter = {
  id: "vietnamworks",
  label: "VietnamWorks",
  sources: ["vietnamworks"],
  hosts: ["www.vietnamworks.com", "vietnamworks.com"],
  loginUrl: "https://www.vietnamworks.com/",
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: first probe showed 'Nộp đơn' and 'Đăng nhập' buttons; a later request returned 403 Forbidden (intermittent anti-bot). Flow after login is unverified.",
  guidance: `The job page shows "Nộp đơn" (Apply) and "Đăng nhập" buttons. If the page shows 403 Forbidden, a Cloudflare/anti-bot interstitial, or a verification challenge, call finish_form with status blocked and blocked_by captcha. Never bypass it.
Click "Nộp đơn" once. If a login form or password field appears, call finish_form blocked with blocked_by login. Do not sign in or register. If an application form/modal opens for a signed-in session, fill required fields, upload the CV PDF if asked, and report the final submit control without clicking it.`,
};
