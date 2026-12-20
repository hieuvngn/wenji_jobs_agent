import type { PlatformAdapter } from "../types";

export const adapterVieclamtot: PlatformAdapter = {
  id: "vieclamtot",
  label: "Vieclamtot (Chợ Tốt Jobs)",
  sources: ["vieclamtot"],
  hosts: ["www.vieclamtot.com", "vieclamtot.com"],
  loginUrl: "https://id.chotot.com/login",
  loginUrlPatterns: [/id\.chotot\.com\/(?:login|signin)/i],
  supportLevel: "C",
  requiresLogin: true,
  verification: "anti-bot-checked",
  notes: "Checked 2026-12-18: one probe hit a Cloudflare security-check page ('Thực hiện xác minh bảo mật'); the page otherwise shows 'Ứng tuyển' and a Chợ Tốt login link. Flow unverified.",
  guidance: `This site uses Cloudflare bot verification and a Chợ Tốt account. If the page shows "Chờ một chút...", "Thực hiện xác minh bảo mật", "verify you are human" or any Cloudflare challenge, call finish_form with status blocked and blocked_by captcha. Never try to bypass it.
If the job page loads, clicking "Ứng tuyển" may require login (id.chotot.com/login) or open a chat/contact flow rather than a form. If login/account is required, call finish_form blocked with blocked_by login. Do not start chats or contact the employer unless a clear application form is shown. Report a final submit control without clicking it.`,
};
