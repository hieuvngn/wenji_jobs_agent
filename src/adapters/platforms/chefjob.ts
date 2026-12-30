import type { PlatformAdapter } from "../types";

export const adapterChefjob: PlatformAdapter = {
  id: "chefjob",
  label: "ChefJob",
  sources: ["chefjob"],
  hosts: ["chefjob.vn"],
  loginUrl: "https://chefjob.vn/dang-nhap",
  loginUrlPatterns: [/\/dang-nhap(?:[?#/]|$)/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-30: on the job detail page the 'Ứng Tuyển Ngay' button links to /dang-nhap?return=<base64 job URL>&msg=require_login; /dang-nhap is the email/password page. The separate 'Đăng Ký Hỗ Trợ/Tư Vấn' button opens a generic consultation lead form, not the job application.",
  guidance: `The only job-application entry, "Ứng Tuyển Ngay", redirects to /dang-nhap?return=...&msg=require_login (email/password). If the login page or a password field appears, call finish_form blocked with blocked_by login; never register or reset credentials.
Do not confuse "Đăng Ký Hỗ Trợ/Tư Vấn" with applying: it is a generic consultation form and must not be filled or submitted as the application. After a manual login, open the job again and use the application form/CV upload; if a captcha appears, stop with blocked_by captcha.`,
};
