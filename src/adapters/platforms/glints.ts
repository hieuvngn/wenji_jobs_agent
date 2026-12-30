import type { PlatformAdapter } from "../types";

export const adapterGlints: PlatformAdapter = {
  id: "glints",
  label: "Glints",
  sources: ["glints"],
  hosts: ["glints.com"],
  loginUrl: "https://glints.com/vn/en/login",
  loginUrlPatterns: [/\/(?:login|signup)(?:[?#/]|$)/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-30 (headless Chromium): the job page renders and shows APPLY / APPLY & CHAT ON APP; clicking APPLY navigates to /vn/en/signup?jobTitle=...&id=...&next=... (Google/email signup) and the header Login goes to /vn/en/login. Plain HTTP fetches may receive a Glints Firewall/Cloudflare 403; the real browser renders the page. No guest apply.",
  guidance: `Glints requires a candidate account to apply. The "APPLY" button goes to a signup/login page (/vn/en/signup or /vn/en/login, with Google sign-in). If a login/signup form, Google account chooser, or password appears, call finish_form blocked with blocked_by login; never create an account or perform OAuth.
If the page instead shows the Glints application form under an existing session, fill the ordinary fields, answer screening questions from the candidate profile, and upload the prepared CV PDF where a file input is offered. "APPLY & CHAT ON APP" may open an app/QR prompt rather than a web form: do not scan QR codes or install apps; if that is the only path, finish blocked_by other with a summary that the mobile app is required.
If a "Firewall", "Just a moment" or Cloudflare challenge appears, do not bypass it: finish blocked_by captcha.`,
};
