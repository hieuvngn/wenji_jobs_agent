import type { PlatformAdapter } from "../types";

export const adapterCareerviet: PlatformAdapter = {
  id: "careerviet",
  label: "CareerViet",
  sources: ["careerviet"],
  hosts: ["careerviet.vn"],
  loginUrl: "https://careerviet.vn/vi/jobseekers/login",
  loginUrlPatterns: [/\/jobseekers\/login/i],
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "form-public-checked",
  notes: "Checked 2026-12-18: public apply page /vi/jobseekers/jobs/apply?job_id=<id> has upload/firstname/lastname/email/agree fields and a visible text captcha field. Submit not verified end-to-end.",
  resolveApplyUrl: (job) => {
    const suffix = /\.([A-Za-z0-9]{4,})\.html(?:$|[?#])/.exec(job.url)?.[1];
    const jobId = suffix ?? job.externalId;
    return jobId ? `https://careerviet.vn/vi/jobseekers/jobs/apply?job_id=${encodeURIComponent(jobId)}` : job.url;
  },
  guidance: `The application page is "NỘP HỒ SƠ ỨNG TUYỂN" with a form containing attach_file (CV upload), lastname, firstname, email, chkAgree and a visible captcha text input (name "captcha").
If the page shows a visible captcha field or any image/checkbox CAPTCHA challenge, do not fill or solve it: call finish_form with status blocked and blocked_by captcha. The user can enter it manually later.
If the page asks you to sign in (jobseekers/login or a password field), call finish_form with status blocked and blocked_by login; do not authenticate. When already logged in, choose the account's saved profile/CV option if the page offers it, otherwise upload the CV file. Tick the agreement checkbox only when the text matches consent to submit this application; never tick unrelated marketing boxes.`,
};
