import type { PlatformAdapter } from "../types";

export const adapterNeu: PlatformAdapter = {
  id: "neu",
  label: "NEU Job Portal",
  sources: ["neu"],
  hosts: ["jobs.neu.edu.vn"],
  loginUrl: "https://jobs.neu.edu.vn/login",
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "submit-verified",
  notes: "Checked 2026-12-18: clicking the visible 'Nộp CV' link opens #apply_job_popup modal with #formUploadCV (name, email, note, file). Pilot submit with test data succeeded: POST /upload-cv returned {error:false, message:'Nộp CV thành công!'} and the modal closed. The page uses an invisible reCAPTCHA (auto-executes; visible challenge not bypassed).",
  guidance: `The job page contains several forms. Ignore the login/signup and contact forms. Click the visible "Nộp CV" link (href "#apply_job_popup") once to open the application modal; do not press it again if the form already appeared.
Inside the modal, use #formUploadCV: fields name, email, note (optional intro), and file (accept application/pdf). Fill name, email, a short note if useful, and upload the prepared CV PDF to #file. The submit control is the "Gửi" button inside #formUploadCV; report it in finish_form, never click it.
The site runs an invisible reCAPTCHA automatically on submit; it is not a visible challenge. If a visible reCAPTCHA challenge appears, or the page refuses the submission because of reCAPTCHA/verification, call finish_form with status blocked and blocked_by captcha. Never interact with the reCAPTCHA widget.
Success looks like a "Nộp CV thành công!" message/JSON response and the modal closing. If the form requires login instead, call finish_form blocked with blocked_by login.`,
};
