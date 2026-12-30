import type { PlatformAdapter } from "../types";

export const adapterMuaban: PlatformAdapter = {
  id: "muaban",
  label: "Mua Bán Việc Làm",
  sources: ["muaban"],
  hosts: ["muaban.net"],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-30 (headless Chromium): 'Ứng tuyển ngay' opens an in-page 'Đăng nhập / Đăng ký' modal ('Nhập số điện thoại để tiếp tục') — phone OTP; plain GET /login and /dang-nhap return 404, the modal is the login surface. The account system may use Chợ Tốt SSO (id.chotot.com, already covered by the common login patterns).",
  guidance: `The "Ứng tuyển ngay" button opens an in-page login/register modal asking for a phone number and OTP (the flow may redirect to id.chotot.com). Never enter a phone number, OTP, password, or create an account. If the modal or an id.chotot.com login appears, call finish_form blocked with blocked_by login.
After a manual login in the same browser profile, click "Ứng tuyển ngay" again and fill the contact/application form shown, uploading the CV PDF if a file input exists. If the poster only leaves a phone/Zalo contact and no form, finish blocked_by other with a summary that direct contact is required. Never solve a captcha.`,
};
