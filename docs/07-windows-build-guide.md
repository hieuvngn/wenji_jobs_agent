# Hướng dẫn build bản desktop Windows trên máy Windows

Tài liệu này dành cho người **build bộ cài Windows x64 (NSIS)** của **Wenji Jobs** từ mã nguồn trên một máy Windows. Máy đích khi cài bản build không cần Node.js, npm, tsx hay Playwright vì bộ cài đã kèm sẵn Electron, Playwright Firefox và Chromium headless shell.

## 1. Kết quả cần đạt

Sau khi build thành công trên Windows:

- `release\Wenji-Jobs-Setup-1.2.0-x64.exe` — installer NSIS x64 (chọn thư mục cài đặt, tạo shortcut Desktop/Start Menu).
- `release\win-unpacked\Wenji Jobs.exe` — bản chạy trực tiếp, dùng để smoke test trước khi phát hành.
- `release\win-unpacked\resources\browsers\` — Playwright Firefox, FFmpeg và Chromium headless shell bản Windows được đóng gói kèm.
- `release\win-unpacked\resources\web\`, `plugins\`, `THIRD_PARTY_NOTICES.md`, `app.asar` và `app.asar.unpacked\`.

Thông tin bản phát hành hiện tại:

- Tên sản phẩm: **Wenji Jobs** (`electron-builder.yml`).
- Version lấy từ `package.json` (hiện `1.2.0`); tên artifact dùng `${version}` nên tự đổi khi tăng version.
- Bản build **chưa ký số**, chưa có auto-update. Windows SmartScreen có thể cảnh báo khi chạy installer; đó không phải lỗi build.

## 2. Yêu cầu máy build Windows

- Windows 10/11 x64 hoặc Windows Server 2022 x64.
- **Node.js >= 22.13 x64**; khuyến nghị **Node.js 24.x x64** (workflow CI dùng Node 24).
- `npm` đi kèm Node.js. Có thể dùng Git để clone, hoặc tải ZIP mã nguồn và giải nén.
- PowerShell (chạy các lệnh bên dưới tại thư mục gốc repo).
- **Kết nối Internet ở lần build đầu** để tải npm packages, Playwright browser builds, Electron và công cụ NSIS của electron-builder.
- Dung lượng trống **tối thiểu khoảng 5 GB** trong quá trình build:
  - `node_modules\` khoảng vài trăm MB.
  - `build\browsers\` khoảng 600 MB.
  - `release\` khoảng 1–2 GB (unpacked + installer).
  - Cache electron-builder trong `%LOCALAPPDATA%\electron-builder\Cache\` vài trăm MB.
- Không cần Visual Studio, Windows SDK, trình biên dịch native hay quyền Administrator cho bước build.
- Không cần `GH_TOKEN`/token GitHub; script `package:win` đã truyền `--publish never` nên an toàn cả khi biến môi trường `CI=true`.
- **Phải chuẩn bị browser binaries trên Windows**: `npm run prepare:browsers` tải bản Windows của Firefox/Chromium headless shell vào `build\browsers`. Không copy thư mục `build\browsers` từ máy Linux/macOS sang.

## 3. Chuẩn bị mã nguồn

Mở PowerShell tại thư mục làm việc (nên dùng đường dẫn ngắn, không nằm trong thư mục OneDrive đang đồng bộ):

```powershell
git clone https://github.com/hieuvngn/wenji_jobs_agent.git
Set-Location .\wenji_jobs_agent
```

Nếu nhận mã nguồn dạng ZIP, giải nén đến đường dẫn ngắn như `C:\build\wenji_jobs_agent` rồi `Set-Location` vào đó. Đảm bảo thư mục hiện tại có `package.json`, `electron-builder.yml` và `scripts\build.mjs`.

Kiểm tra mã nguồn đang đúng nhánh/commit cần build:

```powershell
git status
git log -1 --oneline
```

Nếu build cho một tag phát hành:

```powershell
git fetch --tags
git checkout <tag>
```

## 4. Cài dependency

Kiểm tra Node.js/npm trước:

```powershell
node -v
npm -v
```

Cài đúng dependency theo `package-lock.json`:

```powershell
npm ci
```

- Dùng `npm ci` (không phải `npm install`) để đảm bảo đúng version trong lockfile.
- Nếu dùng `nvm-windows`, cài/chuyển sang Node 24 x64 trước khi chạy `npm ci`.

## 5. Tải trình duyệt đi kèm

```powershell
npm run prepare:browsers
```

Script này tải **Playwright Firefox**, **FFmpeg** và **Chromium headless shell** bản Windows vào `build\browsers\` bằng đúng revision của `playwright@1.65.2`; script tự đặt `PLAYWRIGHT_BROWSERS_PATH` cho tiến trình Playwright.

Kiểm tra hai browser đi kèm hoạt động:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD\build\browsers"
npm run smoke:browsers
```

Kết quả mong đợi:

```text
Bundled browsers OK: firefox=...\build\browsers\firefox-...\firefox.exe
```

- Lệnh `smoke:browsers` kiểm tra Playwright Firefox tồn tại trong `build\browsers` và dùng Chromium headless shell render thử một PDF.
- Phải đặt `PLAYWRIGHT_BROWSERS_PATH` như trên khi chạy `smoke:browsers` thủ công; nếu mở PowerShell mới thì đặt lại biến này. `npm run package:win` tự chạy lại `prepare:browsers` với đúng đường dẫn nên không phụ thuộc biến môi trường này.
- Nếu mạng công ty cần proxy, đặt `$env:HTTP_PROXY`/`$env:HTTPS_PROXY` trước khi tải. Nếu tải bị gián đoạn, chỉ cần xoá `build\browsers` rồi chạy lại `npm run prepare:browsers`.

## 6. Kiểm tra trước khi đóng gói

```powershell
npm run typecheck
```

Lưu ý về `npm test` trên Windows: bộ test hiện có một số assertion kiểm tra quyền POSIX (`0600`/`0700`) không áp dụng trên Windows, nên **không dùng `npm test` làm điều kiện build trên Windows**. Workflow Windows (`.github/workflows/package.yml`) chạy `typecheck`, `prepare:browsers`, `smoke:browsers`, `package:win` và `smoke-electron`; full test suite chạy trên job Linux.

## 7. Build installer Windows

```powershell
npm run package:win
```

Script trong `package.json` thực hiện:

1. `npm run build` — bundle `dist\cli.js`, `dist\server.js`, `dist\electron\main.js` bằng esbuild.
2. `npm run prepare:browsers` — kiểm tra/tải browser vào `build\browsers` (nhanh nếu đã tải ở bước 5).
3. `electron-builder --win --x64 --publish never` — tạo `release\win-unpacked\` và installer NSIS `release\Wenji-Jobs-Setup-<version>-x64.exe`.

Lần build đầu, electron-builder tải Electron 45.8.2 và bộ công cụ NSIS/winCodeSign vào cache `%LOCALAPPDATA%\electron-builder\Cache\`. Cần Internet cho lần đầu; các lần build sau dùng lại cache nếu còn.

Kết quả thành công có dòng tương tự:

```text
building        target=nsis file=release\Wenji-Jobs-Setup-1.2.0-x64.exe
```

và tiến trình kết thúc với exit code `0` (PowerShell: `$LASTEXITCODE` bằng `0`).

## 8. Kiểm tra artifact và chạy thử

Liệt kê output:

```powershell
Get-ChildItem .\release | Select-Object Name, Length, LastWriteTime
```

Smoke test bản unpacked (kiểm tra cửa sổ Electron, `/api/overview`, cấu hình bảo mật cửa sổ, doctor `firefox`/`cv-pdf` từ resources, khởi động Firefox đóng gói và render PDF bằng Chromium headless shell đóng gói):

```powershell
node scripts/smoke-electron.mjs --app "release\win-unpacked\Wenji Jobs.exe"
```

Kết quả mong đợi:

```text
Electron smoke OK: http://127.0.0.1:4310/ title=Tổng quan — Wenji Jobs
```

Tính SHA256 để lưu cùng bản phát hành:

```powershell
Get-FileHash "release\Wenji-Jobs-Setup-1.2.0-x64.exe" -Algorithm SHA256
```

Kiểm tra thủ công tối thiểu trên máy Windows sạch (khuyến nghị dùng VM không cài Node.js):

1. Chạy `release\Wenji-Jobs-Setup-1.2.0-x64.exe`; chọn thư mục cài đặt nếu muốn; hoàn tất cài đặt.
2. Mở **Wenji Jobs** từ Desktop/Start Menu; xác nhận cửa sổ mở giao diện **Tổng quan**, không cần cài Node.js/Playwright.
3. Thử **Cài đặt** (kết nối tài khoản website/LLM, chọn trình duyệt) và đóng app; dữ liệu nằm ở `%USERPROFILE%\.personal-job-agent`.
4. Nếu chỉ muốn chạy không cài, double-click `release\win-unpacked\Wenji Jobs.exe`.

## 9. Build lại sạch (khi cần)

Xoá output tạm và tải lại dependency/browser rồi build lại:

```powershell
Remove-Item -Recurse -Force .\dist, .\release, .\build\browsers -ErrorAction SilentlyContinue
npm ci
npm run package:win
```

- **Không xoá** `build\icon.ico` hoặc `build\icons\`: đây là icon nguồn được Git theo dõi, electron-builder cần chúng khi build.
- Chỉ xoá `%LOCALAPPDATA%\electron-builder\Cache\` khi cache bị hỏng; xoá cache sẽ phải tải lại Electron/NSIS từ Internet.
- Các thư mục sinh ra khi build đã nằm trong `.gitignore` (`dist/`, `release/`, `build/browsers/`, `node_modules/`), không commit chúng vào repo.

## 10. Build và phát hành bằng GitHub Actions

Repo có hai workflow:

- `.github/workflows/release.yml` — **build Windows x64 và tự đăng GitHub Release** khi push tag `v*`; đây là đường phát hành chính thức để người dùng tải.
- `.github/workflows/package.yml` — build thủ công cả Windows lẫn Linux, chỉ upload artifact của Actions (không tạo Release), dùng để kiểm tra trước khi phát hành.

### 10.1. Phát hành bản Windows lên GitHub Release

1. Cập nhật `version` trong `package.json` (ví dụ `1.2.0` → `1.2.1`) và commit thay đổi.
2. Tạo rồi push tag đúng dạng `v<version>`:

   ```powershell
   git tag v1.2.1
   git push origin v1.2.1
   ```

3. Workflow **Release Windows** chạy trên `windows-latest`: `npm ci` → `npm run prepare:browsers` → `npm run smoke:browsers` → `npm run typecheck` → `npm run package:win` → `smoke-electron`; sau đó job `publish` (Ubuntu) tải artifact `.exe`, tạo `SHA256SUMS.txt`, đối chiếu tag với `package.json` và tạo/cập nhật GitHub Release bằng `gh`.
4. Mở **GitHub → Releases** (hoặc đường dẫn `/releases/latest` cho bản mới nhất): release `Wenji Jobs v1.2.1` chứa `Wenji-Jobs-Setup-1.2.1-x64.exe` và `SHA256SUMS.txt`. Gửi link release cho người dùng.

Quy ước và xử lý lại:

- Tag **phải** là `v` + đúng `version` trong `package.json`; bước publish kiểm tra và dừng nếu lệch. Tag bản thử nghiệm chứa dấu `-` (ví dụ `v1.2.1-beta.1`) được đánh dấu **prerelease**.
- Release notes tự động gồm hướng dẫn cài, cảnh báo SmartScreen (bản chưa ký số), bảng SHA-256 và phần "What's Changed" do GitHub sinh.
- Chạy tay: **Actions → Release Windows → Run workflow**, nhập **tag đã tồn tại** trên remote (workflow dùng `--verify-tag`, không tự tạo tag) và có thể chọn **Draft** để tạo bản nháp. Dùng cách này để build/publish lại một tag.
- Nếu release cho tag đã tồn tại, workflow upload đè asset (`--clobber`) và cập nhật notes thay vì tạo release trùng; bản draft được publish khi chạy lại không kèm tùy chọn Draft.
- Workflow `release.yml` chỉ đóng gói và phát hành **Windows**. Bản Linux (AppImage/`.deb`) build thủ công qua workflow **Package desktop app** hoặc `npm run package:linux`.
- Kiểm tra riêng script publish mà không gọi GitHub: đặt một file `.exe` giả vào thư mục rồi chạy `node scripts/publish-release.mjs --tag v1.2.1 --assets-dir <thư mục> --dry-run`.

### 10.2. Build artifact thủ công, không phát hành

Workflow `.github/workflows/package.yml` có job `windows` chạy trên `windows-latest`:

- Cài Node 24, chạy `npm ci`.
- Chạy `npm run prepare:browsers`, `npm run smoke:browsers`, `npm run typecheck`.
- Chạy `npm run package:win`.
- Chạy `node scripts/smoke-electron.mjs --app "release/win-unpacked/Wenji Jobs.exe"`.
- Upload artifact `windows-artifact` gồm `release/*.exe`; job Linux upload `*.AppImage` + `*.deb`.

Cách chạy: vào GitHub repository → tab **Actions** → workflow **Package desktop app** → **Run workflow** (chọn nhánh cần build). Sau khi job `windows` xanh, tải artifact `windows-artifact` để lấy file `Wenji-Jobs-Setup-<version>-x64.exe`. Workflow này **không** chạy khi push tag; tag `v*` do `release.yml` xử lý.

## 11. Lỗi thường gặp và cách xử lý

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| `npm.ps1 cannot be loaded because running scripts is disabled` | ExecutionPolicy của PowerShell chặn script npm | Chạy `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` trong cửa sổ PowerShell hiện tại rồi chạy lại, hoặc dùng `npm.cmd ci` / `npm.cmd run package:win`. |
| `GitHub Personal Access Token is not set...` khi electron-builder chạy | Môi trường có `CI=true` nên electron-builder bật implicit publish | Script trong repo đã có `--publish never`. Nếu gọi electron-builder thủ công, thêm `--publish never` (ví dụ `npx electron-builder --win --x64 --publish never`). Không cần đặt `GH_TOKEN`. |
| `Playwright Firefox not found` khi chạy `smoke:browsers` | Chưa đặt `PLAYWRIGHT_BROWSERS_PATH` trỏ vào `build\browsers`, hoặc chưa tải browser | Chạy `$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD\build\browsers"` rồi `npm run smoke:browsers`; nếu vẫn thiếu, chạy `npm run prepare:browsers`. |
| `prepare:browsers` tải chậm/lỗi mạng hoặc bị proxy chặn | Máy build cần Internet tới npm registry và CDN Playwright/Electron | Cấu hình `$env:HTTP_PROXY`/`$env:HTTPS_PROXY` nếu có proxy; kiểm tra DNS/firewall; xoá `build\browsers` (nếu tải dở) và chạy lại. Có thể dùng cache `%LOCALAPPDATA%\electron-builder\Cache\` từ build thành công trước đó. |
| `EBUSY`, `EPERM`, `Access is denied` khi ghi `release\` | App/Electron/Firefox/Chromium của lần trước còn chạy, antivirus quét file, hoặc thư mục đang đồng bộ | Đóng **Wenji Jobs** và các tiến trình build còn sót trong Task Manager; tạm loại trừ thư mục repo khỏi antivirus/OneDrive; xoá `release\` rồi build lại. |
| `npm test` báo lỗi quyền/permission trên Windows | Test có assertion mode POSIX `0600`/`0700` (không áp dụng Windows) | Không dùng `npm test` làm điều kiện build trên Windows; dùng `npm run typecheck` + `smoke:browsers` + `smoke-electron`. Full test chạy trên Linux CI. |
| Build báo thiếu dung lượng đĩa (`ENOSPC`) | Cần chỗ cho node_modules, browser binaries, release và cache | Giải phóng ổ đĩa để còn tối thiểu khoảng 5 GB trống; xoá `%LOCALAPPDATA%\electron-builder\Cache` nếu không cần cache cũ. |
| Đường dẫn dài/OneDrive gây lỗi khi đóng gói | Đường dẫn chứa ký tự đặc biệt, bị đồng bộ hoặc quá dài | Đặt repo tại đường dẫn ngắn như `C:\build\wenji_jobs_agent`, tắt đồng bộ OneDrive cho thư mục build. |
| `electron-builder` lỗi tải NSIS/7zip/winCodeSign | Cache hỏng hoặc mạng bị chặn | Kiểm tra kết nối tới GitHub/electron-builder CDN; xoá `%LOCALAPPDATA%\electron-builder\Cache\`, chạy lại `npm run package:win`. |
| Windows SmartScreen cảnh báo khi chạy installer | Bản build chưa ký số | Đây là hành vi dự kiến của bản unsigned: **More info → Run anyway** để test. Muốn hết cảnh báo cần ký code signing sau này. |
| Smoke test packaged lỗi do thiếu browser | `build\browsers` bị xoá hoặc bị antivirus cách ly | Chạy lại `npm run prepare:browsers`, kiểm tra `release\win-unpacked\resources\browsers\` có Firefox/Chromium; build lại `package:win` để đóng gói lại resources. |

## 12. Ghi chú phát hành

- Bản Windows hiện **chưa ký số**, **chưa auto-update**, **chưa hỗ trợ macOS**. Bản Linux (`AppImage`/`.deb`) build bằng `npm run package:linux` trên Linux.
- Installer mặc định cài theo người dùng (`perMachine: false`) và cho phép chọn thư mục cài (`allowToChangeInstallationDirectory: true`); shortcut Desktop và Start Menu được tạo với tên **Wenji Jobs**.
- App dùng dữ liệu chung `%USERPROFILE%\.personal-job-agent` với CLI/UI chạy từ mã nguồn; đăng nhập Google mở trình duyệt hệ thống (không nhúng trang đăng nhập Google trong Electron).
- Trước khi phát hành, cập nhật `version` trong `package.json` nếu tăng phiên bản, kiểm tra `THIRD_PARTY_NOTICES.md` và chạy lại quy trình từ mục 7–8. Không commit `release\`, `dist\`, `node_modules\`, `build\browsers\`.
- Phát hành cho người dùng Windows: push tag `v<version>` để workflow `release.yml` tự build và đăng GitHub Release kèm `SHA256SUMS.txt` (xem mục 10.1); không cần đính kèm file thủ công.
