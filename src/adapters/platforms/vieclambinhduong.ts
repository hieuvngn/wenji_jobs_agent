import type { PlatformAdapter } from "../types";

export const adapterVieclambinhduong: PlatformAdapter = {
  id: "vieclambinhduong",
  label: "Việc làm Bình Dương",
  sources: ["vieclambinhduong"],
  hosts: ["vieclambinhduong.com.vn"],
  loginUrl: "https://vieclambinhduong.com.vn/dang-nhap/ung-vien",
  loginUrlPatterns: [/\/dang-nhap(?:[?#/]|$)/i],
  supportLevel: "B",
  requiresLogin: true,
  verification: "login-required-checked",
  notes: "Checked 2026-12-30 (HTTP, bundle.js click handler and the /dang-nhap/ung-vien page): the 'Nộp hồ sơ' button (.callNopHoSo, data-hinhthuc-nophs) runs: logged-out -> showModalLoginUv ('Vui lòng đăng nhập ứng viên để nộp hồ sơ'); incomplete profile -> /ung-vien/cap-nhat-ho-so; hinhthuc 2/empty -> offline notice 'Nhà tuyển dụng không nhận hồ sơ qua email ... Nộp tại địa chỉ' (sampled job 18269 is offline at the company address with a contact phone); hinhthuc 1/3 -> POST api/tuyendung/renderNopHoSo into #modalPublic with #frmNopHS and reCAPTCHA.",
  guidance: `Click "Nộp hồ sơ" once. The site first requires a candidate account: if a login modal (#frm-login-uv) or /dang-nhap/ung-vien appears, finish blocked_by login; never enter credentials or register. After a manual login, if the site redirects to /ung-vien/cap-nhat-ho-so to complete the candidate profile, finish blocked_by login with a summary that the candidate profile must be completed on the site first.
For postings with data-hinhthuc-nophs=2 the site shows an offline notice ("Nhà tuyển dụng không nhận hồ sơ qua email", a company address and phone): there is no web form, so finish blocked with blocked_by other and summarize the offline address/phone; do not invent an email or submit anything.
For hinhthuc 1/3 an online form (#frmNopHS) with reCAPTCHA appears in #modalPublic: fill ordinary fields and upload the CV, but never touch the reCAPTCHA — if a challenge is visible finish blocked_by captcha. Report the final submit control; never click it.`,
};
