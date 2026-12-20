import type { PlatformAdapter } from "../types";

export const adapter123job: PlatformAdapter = {
  id: "123job",
  label: "123Job",
  sources: ["123job"],
  hosts: ["123job.vn"],
  loginUrl: "https://123job.vn/auth/login",
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: 'Nộp hồ sơ online' and 'Đăng nhập để xem chi tiết' redirect to /auth/login. Flow after login is unverified.",
  guidance: `The page may say "Đăng nhập để xem chi tiết" and the "Nộp hồ sơ online" link points to /auth/login. If you are on /auth/login, see a password field, or the apply control redirects to login, call finish_form with status blocked and blocked_by login. Do not sign in or register.
After a manual login, click "Nộp hồ sơ online" and fill the application form shown, uploading the CV to the file input. Never fill the login form. If a captcha or verification challenge appears, stop with blocked_by captcha.`,
};
