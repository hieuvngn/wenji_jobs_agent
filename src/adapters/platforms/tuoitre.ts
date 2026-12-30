import type { PlatformAdapter } from "../types";

export const adapterTuoitre: PlatformAdapter = {
  id: "tuoitre",
  label: "Vieclam Tuổi Trẻ",
  sources: ["tuoitre"],
  hosts: ["vieclam.tuoitre.vn"],
  loginUrl: "https://vieclam.tuoitre.vn/vi/jobseekers/login",
  loginUrlPatterns: [/\/jobseekers\/login/i],
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "form-public-checked",
  notes: "Checked 2026-12-30: vieclam.tuoitre.vn is a CareerViet white-label. The public apply URL /vi/jobseekers/jobs/apply?job_id=<id> returned HTTP 200 with attach_file (CV upload), firstname/lastname/email, chkAgree and a visible captcha field — the same apply contract as careerviet. Submit not verified end-to-end.",
  resolveApplyUrl: (job) => {
    const suffix = /\.([A-Za-z0-9]{4,})\.html(?:$|[?#])/.exec(job.url)?.[1];
    const jobId = suffix ?? job.externalId;
    return jobId
      ? `https://vieclam.tuoitre.vn/vi/jobseekers/jobs/apply?job_id=${encodeURIComponent(jobId)}`
      : job.url;
  },
  guidance: `This is the CareerViet-powered Tuổi Trẻ jobs portal; the application page is "NỘP ĐƠN ỨNG TUYỂN" at /vi/jobseekers/jobs/apply?job_id=... with attach_file (CV upload), lastname, firstname, email, chkAgree and a visible text captcha input (name "captcha").
If a visible captcha field or image/checkbox challenge is present, do not fill or solve it: call finish_form with status blocked and blocked_by captcha; the user can complete it manually. If the page redirects to /vi/jobseekers/login or shows a password field, call finish_form blocked with blocked_by login; do not authenticate. When already logged in, choose the account's saved profile/CV option if offered, otherwise upload the CV PDF. Tick chkAgree only as consent for this application; leave unrelated marketing boxes unticked. Report the final submit control in finish_form; never click it.`,
};
