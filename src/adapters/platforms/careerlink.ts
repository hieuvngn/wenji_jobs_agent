import type { PlatformAdapter } from "../types";

export const adapterCareerlink: PlatformAdapter = {
  id: "careerlink",
  label: "CareerLink",
  sources: ["careerlink"],
  hosts: ["www.careerlink.vn", "careerlink.vn"],
  loginUrl: "https://www.careerlink.vn/",
  loginUrlPatterns: [/\/jobseeker\/login_check/i, /\/jobseeker\/login/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: clicking 'Nộp đơn ngay' opens a login form posting to /jobseeker/login_check. Flow after login is unverified.",
  guidance: `Click "Nộp đơn ngay" if the application form is not already visible. If a login form appears (fields _username/_password, form action containing /jobseeker/login_check) or a password field is visible, call finish_form with status blocked and blocked_by login. Do not sign in or register.
If already signed in and an application form appears, fill required fields and upload the CV. Never submit the final application control; report it in finish_form. If a captcha or verification challenge appears, stop with blocked_by captcha.`,
};
