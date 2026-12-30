import type { PlatformAdapter } from "../types";

export const adapterSanketoan: PlatformAdapter = {
  id: "sanketoan",
  label: "Sàn Kế Toán",
  sources: ["sanketoan"],
  hosts: ["sanketoan.vn"],
  loginUrl: "https://sanketoan.vn/dang-nhap",
  loginUrlPatterns: [/\/dang-nhap(?:[?#/]|$)/i],
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "form-public-checked",
  notes: "Checked 2026-12-30: detail URLs are /cong-viec/<slug>-<id>; the 'ỨNG TUYỂN NHANH' link goes to /ung-tuyen-ngay/<slug>-<id>, a public page carrying #form_register (multipart) POST /ung-tuyen-ngay/job_now with hidden job_id/status_job/_token plus name, email, phone, file (CV) and information_verifier. Login forms (#loginTiva, POST /dang-nhap) also exist in the page chrome but the quick-apply form itself has no password. The 'NỘP HỒ SƠ' button may route to the account profile.",
  resolveApplyUrl: (job) => {
    try {
      const url = new URL(job.url);
      if (url.hostname.endsWith("sanketoan.vn") && url.pathname.startsWith("/cong-viec/")) {
        url.pathname = url.pathname.replace(/^\/cong-viec\//, "/ung-tuyen-ngay/");
        return url.toString();
      }
    } catch {
      // fall through to the original URL
    }
    return job.url;
  },
  guidance: `The tool opens the public quick-apply page /ung-tuyen-ngay/<job> directly. Use the form #form_register, not the /dang-nhap login form: fill name (họ tên), email, phone, a short information_verifier note if useful, and upload the CV PDF to the file input. Report the form's submit button ("Ứng tuyển"/"Gửi") in finish_form; never click it.
If the page instead requires login (#loginTiva or a visible password) or redirects to /dang-nhap, finish blocked_by login; do not register. If a captcha appears, blocked_by captcha. Ignore the site's CV-builder and paid-service links.`,
};
