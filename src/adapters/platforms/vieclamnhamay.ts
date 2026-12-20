import type { PlatformAdapter } from "../types";

export const adapterVieclamnhamay: PlatformAdapter = {
  id: "vieclamnhamay",
  label: "Vieclamnhamay",
  sources: ["vieclamnhamay"],
  hosts: ["vieclamnhamay.vn"],
  loginUrl: "https://vieclamnhamay.vn/",
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Pilot 2026-12-18: the visible apply control is 'Đăng nhập để nộp hồ sơ' opening #loginModal; the application form (#w0 inside hidden #modal-apply-job, posting to the job URL with Resume[...]) is not reachable for guests. Earlier probe wrongly counted the hidden modal as a public form. Flow after login is unverified.",
  guidance: `The visible apply control is "Đăng nhập để nộp hồ sơ" / "ĐĂNG NHẬP", which opens a login modal (#loginModal, form action /dang-nhap). The application form (#w0 inside #modal-apply-job) is present in the DOM but hidden and not usable without signing in.
Click the visible apply control once. If a login modal, password field, or login requirement appears — the normal guest case — call finish_form with status blocked and blocked_by login. Do not sign in or register, and do not fill hidden forms.
If the user is already signed in and the application modal becomes visible, use the #w0 form fields: Resume[full_name], Resume[phone], Resume[birthday_d/m/y] (optional), Resume[email], Resume[address], Resume[province], Resume[resume_file] (upload the prepared CV PDF), Resume[resume_file_name], and checkbox #resume-agreement. Ignore the comment form (/comment/insert) and language switcher.
Report the "NỘP ĐƠN" submit control in finish_form without clicking it. If a captcha or verification challenge appears, stop with blocked_by captcha.`,
};
