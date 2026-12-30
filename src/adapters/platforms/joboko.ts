import type { JobPosting } from "../../types";
import type { PlatformAdapter } from "../types";

export type JobokoSite = {
  id: string;
  label: string;
  host: string;
};

/**
 * JobOKO white-label portals (the university boards plus seibconnect.com).
 *
 * Verified 2026-12-30 against live detail pages and the /ung-tuyen-j<id>
 * endpoint: the fast-apply entry is an account-creation/application wizard
 * backed by the shared joboko.com candidate account, so every site in this
 * family is login-gated. Detail URLs end with `-jxi<digits>`; the apply
 * endpoint is `/ung-tuyen-j<digits>` on the same host.
 */
export function jobokoApplyUrl(job: Pick<JobPosting, "url">): string {
  const match = /jxi(\d+)(?:[/?#]|$)/i.exec(job.url);
  const id = match?.[1];
  if (!id) return job.url;
  try {
    const url = new URL(job.url);
    url.pathname = `/ung-tuyen-j${id}`;
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return job.url;
  }
}

const JOBOKO_GUIDANCE = `This JobOKO-powered portal shares the joboko.com candidate account system and requires an account to apply. The tool opens the /ung-tuyen-j<id> application entry directly.
Logged out, the page shows "Bước 1 Nhập thông tin liên hệ" with Email, Mật khẩu (password), personal fields (Họ và tên, Điện thoại, Ngày sinh, Giới tính) and sometimes student fields (Mã số sinh viên, Khoa/Viện, Chuyên ngành, Lớp, Khóa). Never fill a password, create an account, request an OTP, or invent a student/employee ID. If a password field, a registration form, or /dang-nhap appears, call finish_form with status blocked and blocked_by login; do not authenticate.
After the user logs in manually in the same browser profile, the apply flow offers a fast-apply modal with CV upload (form #frmSumitFile, file control CVUploadNew / "Upload CV") and saved online CVs. Upload the prepared CV PDF to the file input, fill only ordinary contact fields the account does not already provide, and leave school/student fields blank unless the candidate profile supplies them.
Never fill email/SMS OTP or verification codes; if one is requested, finish blocked_by login. If a CAPTCHA appears, finish blocked_by captcha. Report the final "Ứng tuyển"/"Nộp hồ sơ" send control in finish_form; never click it.`;

export function makeJobokoAdapter(site: JobokoSite): PlatformAdapter {
  return {
    id: site.id,
    label: site.label,
    sources: [site.id],
    hosts: [site.host],
    loginUrl: `https://${site.host}/dang-nhap`,
    loginUrlPatterns: [/\/dang-nhap(?:[?#/]|$)/i],
    resolveApplyUrl: jobokoApplyUrl,
    supportLevel: "B",
    requiresLogin: true,
    verification: "login-required-checked",
    notes: `Checked 2026-12-30 (read-only HTTP + headless Chromium): on ${site.host} the detail page's "Ứng tuyển" button links to /ung-tuyen-j<id> and "Đăng nhập" links to /dang-nhap?rurl=...%3fapply%3dtrue. The /ung-tuyen-j<id> page (verified live on the JobOKO family, e.g. hus and seibconnect) is a multi-step wizard that creates a shared joboko.com account — Email + Mật khẩu plus personal/student fields — or logs in; there is no guest apply.`,
    guidance: JOBOKO_GUIDANCE,
  };
}
