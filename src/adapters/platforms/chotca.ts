import type { PlatformAdapter } from "../types";

export const adapterChotca: PlatformAdapter = {
  id: "chotca",
  label: "Chốt Ca",
  sources: ["chotca"],
  hosts: ["chotca.com"],
  loginUrl: "https://chotca.com/dang-nhap",
  loginUrlPatterns: [/\/dang-nhap(?:[?#/]|$)/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-30 (headless Chromium): clicking the header 'Ứng tuyển' opens the modal 'Đăng nhập để ứng tuyển' with input worker-email and a 'Tiếp theo' step; the header login link is /dang-nhap?next=<job>. Email/OTP or password is required before applying.",
  guidance: `Clicking "Ứng tuyển" opens "Đăng nhập để ứng tuyển" (an email step "Tiếp theo", followed by OTP/password). If this modal or /dang-nhap appears, call finish_form blocked with blocked_by login; never enter an email/OTP/password or register.
After a manual login, use "Ứng tuyển" again and complete the application form. Chốt Ca focuses on part-time/local shift work and may ask availability or shift questions — answer from the candidate profile. Upload the CV only if a file input is offered; many listings use a short profile form. If the poster asks for Zalo/phone contact outside the site, summarize it instead of navigating away.`,
};
