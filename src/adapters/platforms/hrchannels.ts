import type { PlatformAdapter } from "../types";

export const adapterHrchannels: PlatformAdapter = {
  id: "hrchannels",
  label: "HRchannels",
  sources: ["hrchannels"],
  hosts: ["hrchannels.com"],
  loginUrl: "https://hrchannels.com/",
  loginUrlPatterns: [/\/account\/loginpopup/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-18: clicking 'ỨNG TUYỂN' opens a login popup posting to /Account/LoginPopup (Email/Password). Flow after login is unverified.",
  guidance: `Click "ỨNG TUYỂN" or "Ứng tuyển" once. If a login popup/form appears (action /Account/LoginPopup, fields Email/Password), call finish_form with status blocked and blocked_by login. Do not sign in or register; do not use language switcher or newsletter forms.
If already signed in and an application form or modal appears, fill it and upload the CV PDF. Never click the final submit control; report it in finish_form. If a captcha appears, stop with blocked_by captcha.`,
};
