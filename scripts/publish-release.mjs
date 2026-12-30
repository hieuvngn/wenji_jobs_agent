#!/usr/bin/env node
/**
 * Publish packaged desktop assets to a GitHub Release.
 *
 * Chạy trong job `publish` của .github/workflows/release.yml. Cũng chạy được
 * tay với `--dry-run` để kiểm tra tag/version, SHA-256 và nội dung release notes
 * mà không gọi GitHub.
 *
 *   node scripts/publish-release.mjs --tag v1.2.0 --assets-dir assets
 *   node scripts/publish-release.mjs --tag v1.2.0 --assets-dir /tmp/a --dry-run
 *
 * Phụ thuộc: `gh` đã đăng nhập (trên CI dùng GITHUB_TOKEN). Chỉ dùng Node stdlib.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

const HELP = `publish-release.mjs — đăng asset desktop lên GitHub Release

Tham số:
  --tag <tag>           Tag phát hành, dạng v<semver> (ví dụ v1.2.0, v1.2.0-beta.1).
                        Mặc định lấy từ biến RELEASE_TAG.
  --assets-dir <dir>    Thư mục chứa installer (.exe) đã tải từ artifact (mặc định: assets).
  --package-json <file> package.json để đối chiếu version (mặc định: package.json của repo).
  --draft               Tạo/cập nhật release ở trạng thái draft.
  --dry-run             Chỉ tính toán và in kế hoạch, không gọi gh.
  -h, --help            In trợ giúp.

Quy ước: tag phải là "v" + version trong package.json. Sinh SHA256SUMS.txt và
release-notes.md trong assets-dir; chỉ upload installer + SHA256SUMS.txt.
`;

function parseArgs(argv) {
  const args = {
    tag: process.env.RELEASE_TAG?.trim() || "",
    assetsDir: "assets",
    packageJson: path.join(repoRoot, "package.json"),
    draft: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag") {
      args.tag = (argv[i + 1] ?? "").trim();
      i += 1;
    } else if (arg === "--assets-dir") {
      args.assetsDir = argv[i + 1] ?? args.assetsDir;
      i += 1;
    } else if (arg === "--package-json") {
      args.packageJson = argv[i + 1] ?? args.packageJson;
      i += 1;
    } else if (arg === "--draft") {
      args.draft = true;
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write(HELP);
      process.exit(0);
    } else {
      throw new Error(`Tham số không hợp lệ: ${arg}\n${HELP}`);
    }
  }
  if (!args.tag) throw new Error("Thiếu --tag (hoặc biến RELEASE_TAG).\n" + HELP);
  return args;
}

function parseTag(tag) {
  const match = TAG_RE.exec(tag);
  if (!match) {
    throw new Error(
      `Tag "${tag}" không đúng định dạng. Dùng v<semver>, ví dụ v1.2.0 hoặc v1.2.0-beta.1.`,
    );
  }
  return { prerelease: Boolean(match[4]) };
}

function readPackageVersion(packageJsonPath) {
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  if (!pkg.version || typeof pkg.version !== "string") {
    throw new Error(`Không đọc được "version" từ ${packageJsonPath}`);
  }
  return pkg.version;
}

function walkFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files.sort();
}

function sha256OfFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function buildNotes({ tag, version, assets, changelog }) {
  const checksumLines = assets.map((a) => `${a.hash}  ${a.name}`).join("\n");
  const exeNames = assets
    .filter((a) => a.name.toLowerCase().endsWith(".exe"))
    .map((a) => a.name);
  const primaryExe = exeNames[0] ?? `Wenji-Jobs-Setup-${version}-x64.exe`;
  const allNames = assets.map((a) => a.name);
  const debName = allNames.find((n) => n.toLowerCase().endsWith(".deb"));
  const appImageName = allNames.find((n) => n.toLowerCase().endsWith(".appimage"));
  const hasLinux = Boolean(debName || appImageName);
  const platformIntro = hasLinux
    ? "Bản phát hành gồm bộ cài **Windows x64** và gói **Linux x64** (AppImage/`.deb`). Mọi bản đều kèm Electron, Playwright Firefox, FFmpeg và Chromium headless shell — máy đích **không cần cài Node.js, npm, tsx hay Playwright**."
    : "Bản cài đặt **Windows x64** của Wenji Jobs. Bộ cài đã kèm Electron, Playwright Firefox, FFmpeg và Chromium headless shell — máy đích **không cần cài Node.js, npm, tsx hay Playwright**.";
  const linuxLines = hasLinux
    ? [
        "### Cài đặt trên Linux",
        "",
        ...(debName
          ? [
              `**Debian/Ubuntu (.deb):** tải \`${debName}\` rồi chạy:`,
              "",
              "```bash",
              `sudo apt install "./${debName}"`,
              "```",
              "",
            ]
          : []),
        ...(appImageName
          ? [
              `**AppImage (chạy trực tiếp trên mọi distro):** tải \`${appImageName}\`, rồi:`,
              "",
              "```bash",
              `chmod +x "./${appImageName}"`,
              `"./${appImageName}"`,
              "```",
              "",
            ]
          : []),
      ]
    : [];

  const lines = [
    `## Wenji Jobs ${tag}`,
    "",
    platformIntro,
    "",
    "### Cài đặt trên Windows",
    "",
    `1. Trong mục **Assets** bên dưới, tải **\`${primaryExe}\`**.`,
    "2. Chạy file `.exe`, chọn thư mục cài đặt nếu muốn, rồi hoàn tất để tạo shortcut **Desktop/Start Menu**.",
    "3. Mở **Wenji Jobs**. Dữ liệu người dùng nằm tại `%USERPROFILE%\\.personal-job-agent`.",
    "",
    "> [!WARNING]",
    "> Bản cài đặt hiện **chưa được ký số**. Windows SmartScreen có thể hiển thị cảnh báo — chọn **More info → Run anyway** để tiếp tục. Đây là hành vi dự kiến của bản unsigned, không phải lỗi bộ cài.",
    "",
    "### Kiểm tra SHA-256",
    "",
    "```text",
    checksumLines,
    "```",
    "",
    "Hoặc tải `SHA256SUMS.txt` cùng release và đối chiếu trên PowerShell:",
    "",
    "```powershell",
    `Get-FileHash ".\\${primaryExe}" -Algorithm SHA256`,
    "```",
    "",
    ...linuxLines,
    "### Giới hạn của bản này",
    "",
    "- Chưa có auto-update; chưa hỗ trợ macOS.",
    hasLinux
      ? "- Bản Linux đính kèm AppImage và `.deb`; nếu thiếu gói cho nền tảng của bạn, hãy build bằng workflow **Package desktop app** hoặc `npm run package:linux`."
      : "- Bản Linux (AppImage/`.deb`) được build bằng workflow **Package desktop app** hoặc `npm run package:linux`.",
    "- Đăng nhập Google mở trình duyệt hệ thống, không nhúng trang đăng nhập trong Electron.",
    "- Hướng dẫn build/kiểm tra đầy đủ: `docs/07-windows-build-guide.md` trong kho mã nguồn.",
  ];

  if (changelog && changelog.trim()) {
    lines.push("", "---", "", "## Thay đổi trong bản này", "", changelog.trim());
  }

  lines.push("");
  return lines.join("\n");
}

function runGh(args, { capture = false } = {}) {
  const result = spawnSync("gh", args, {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) throw result.error;
  if (result.status === null) throw new Error("Tiến trình gh bị dừng bởi signal.");
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function releaseExists(tag) {
  const result = runGh(["release", "view", tag, "--json", "tagName"], { capture: true });
  return result.status === 0;
}

function fetchGeneratedNotes(tag) {
  try {
    let repo = process.env.GITHUB_REPOSITORY?.trim();
    if (!repo) {
      const view = runGh(
        ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"],
        { capture: true },
      );
      repo = view.status === 0 ? view.stdout.trim() : "";
    }
    if (!repo) {
      console.warn("! Không xác định được repo để lấy release notes tự động; bỏ qua phần What's Changed.");
      return "";
    }
    const result = runGh(
      [
        "api",
        `repos/${repo}/releases/generate-notes`,
        "-f",
        `tag_name=${tag}`,
        "--jq",
        ".body",
      ],
      { capture: true },
    );
    if (result.status !== 0) {
      console.warn(
        `! Lấy release notes tự động thất bại: ${(result.stderr || result.stdout).trim()}`,
      );
      return "";
    }
    return result.stdout.trim();
  } catch (error) {
    console.warn(`! Lỗi khi lấy release notes tự động: ${error?.message || error}`);
    return "";
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tagInfo = parseTag(args.tag);
  const version = readPackageVersion(args.packageJson);
  const expectedTag = `v${version}`;
  if (args.tag !== expectedTag) {
    throw new Error(
      `Tag ${args.tag} không khớp version ${version} trong package.json (tag mong đợi: ${expectedTag}). ` +
        `Cập nhật "version" trong package.json, commit rồi tạo lại tag.`,
    );
  }

  const assetsDir = path.resolve(process.cwd(), args.assetsDir);
  if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) {
    throw new Error(`Thư mục assets không tồn tại hoặc không phải thư mục: ${assetsDir}`);
  }

  const artifactPaths = walkFiles(assetsDir);
  if (artifactPaths.length === 0) throw new Error(`Thư mục assets trống: ${assetsDir}`);

  const assets = [];
  for (const abs of artifactPaths) {
    assets.push({ abs, name: path.basename(abs), hash: await sha256OfFile(abs) });
  }

  const exeAssets = assets.filter((a) => a.name.toLowerCase().endsWith(".exe"));
  if (exeAssets.length === 0) {
    throw new Error(
      `Không tìm thấy file .exe trong ${assetsDir}. Artifact tải về có thể bị sai cấu trúc.`,
    );
  }

  const basenames = new Set();
  for (const asset of assets) {
    if (basenames.has(asset.name)) {
      throw new Error(`Trùng tên file trong assets, không thể upload cùng release: ${asset.name}`);
    }
    basenames.add(asset.name);
  }

  const checksumText = `${assets.map((a) => `${a.hash}  ${a.name}`).join("\n")}\n`;
  const checksumPath = path.join(assetsDir, "SHA256SUMS.txt");
  fs.writeFileSync(checksumPath, checksumText, "utf8");

  const changelog = args.dryRun ? "" : fetchGeneratedNotes(args.tag);
  const notes = buildNotes({ tag: args.tag, version, assets, changelog });
  const notesPath = path.join(assetsDir, "release-notes.md");
  fs.writeFileSync(notesPath, notes, "utf8");

  const uploadPaths = [...assets.map((a) => a.abs), checksumPath];
  const title = `Wenji Jobs ${args.tag}`;

  if (args.dryRun) {
    console.log("=== DRY RUN (không gọi gh) ===");
    console.log(
      `Tag: ${args.tag} | version: ${version} | prerelease: ${tagInfo.prerelease} | draft: ${args.draft}`,
    );
    console.log("Files upload:", uploadPaths);
    console.log("--- SHA256SUMS.txt ---");
    process.stdout.write(checksumText);
    console.log("--- release-notes.md ---");
    process.stdout.write(notes);
    console.log("\n--- gh release create (xem trước) ---");
    const preview = [
      "gh",
      "release",
      "create",
      args.tag,
      ...uploadPaths,
      "--title",
      title,
      "--notes-file",
      notesPath,
      "--verify-tag",
    ];
    if (tagInfo.prerelease) preview.push("--prerelease");
    if (args.draft) preview.push("--draft");
    console.log(preview.join(" "));
    console.log(
      "(Nếu release đã tồn tại: gh release upload <tag> <files> --clobber rồi gh release edit --notes-file ...)",
    );
    return;
  }

  if (releaseExists(args.tag)) {
    console.log(`Release ${args.tag} đã tồn tại — upload đè asset (--clobber) và cập nhật notes.`);
    runGh(["release", "upload", args.tag, ...uploadPaths, "--clobber"]);
    const editArgs = [
      "release",
      "edit",
      args.tag,
      "--title",
      title,
      "--notes-file",
      notesPath,
    ];
    if (tagInfo.prerelease) editArgs.push("--prerelease");
    // --draft=false cũng chính thức publish một release đang ở dạng draft.
    editArgs.push(args.draft ? "--draft" : "--draft=false");
    runGh(editArgs);
  } else {
    const createArgs = [
      "release",
      "create",
      args.tag,
      ...uploadPaths,
      "--title",
      title,
      "--notes-file",
      notesPath,
      "--verify-tag",
    ];
    if (tagInfo.prerelease) createArgs.push("--prerelease");
    if (args.draft) createArgs.push("--draft");
    runGh(createArgs);
  }

  console.log(`Đã publish GitHub Release ${args.tag}.`);
}

main().catch((error) => {
  console.error(`Lỗi publish release: ${error?.message || error}`);
  process.exit(1);
});
