import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MissingCvError } from "../errors";
import type { CandidateProfile, CvAttachment } from "../types";
import { buildResumeHtml } from "@/lib/resume/render-html";
import { parseResumeData } from "@/lib/resume/schema";
import {
  closeSharedPlaywrightBrowser,
  createPlaywrightPdfRenderer,
} from "@/server/cv-export/playwright-renderer";

export type PdfRenderer = {
  render(input: { html: string; language: string }): Promise<Uint8Array>;
};

async function renderWithSharedChromium(
  html: string,
  language: string,
): Promise<Uint8Array> {
  try {
    return await createPlaywrightPdfRenderer().render({ html, language });
  } finally {
    // The reused website renderer keeps a process-wide Chromium for Next.js;
    // in this CLI we close it so the command exits instead of hanging.
    await closeSharedPlaywrightBrowser();
  }
}

export type PrepareCvOptions = {
  profile: CandidateProfile;
  cvDir: string;
  cvObjectsDir: string;
  overridePath?: string;
  documentId?: string;
  renderer?: PdfRenderer;
};

function sha256(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString("latin1").startsWith("%PDF-");
}

function writePrivateFile(target: string, bytes: Uint8Array): void {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, bytes, { mode: 0o600 });
  fs.renameSync(temp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    // best effort
  }
}

/**
 * Resolve an object key from the website's private object storage without
 * allowing traversal or access outside the owner's prefix.
 */
export function readStorageObject(
  storageRoot: string,
  ownerUserId: string,
  objectKey: string,
): Buffer | null {
  if (!objectKey.startsWith(`${ownerUserId}/`)) return null;
  if (objectKey.includes("\\")) return null;
  const segments = objectKey.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  const rootResolved = path.resolve(storageRoot);
  const target = path.resolve(rootResolved, objectKey);
  const relative = path.relative(rootResolved, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  try {
    const stat = fs.statSync(target);
    if (!stat.isFile()) return null;
    return fs.readFileSync(target);
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildPlainCvHtml(name: string | null, text: string, language: string): string {
  const title = name?.trim() || (language === "vi" ? "Hồ sơ ứng tuyển" : "Curriculum Vitae");
  return `<!doctype html>
<html lang="${escapeHtml(language)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: Arial, Helvetica, "Liberation Sans", sans-serif; font-size: 11pt; line-height: 1.45; margin: 18mm 16mm; color: #111; }
  h1 { font-size: 16pt; margin: 0 0 10pt; }
  pre { white-space: pre-wrap; font-family: inherit; margin: 0; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<pre>${escapeHtml(text)}</pre>
</body>
</html>`;
}

function shortHash(bytes: Uint8Array): string {
  return sha256(bytes).slice(0, 12);
}

/**
 * Prepare the CV file that will be uploaded by the browser engine.
 * Priority: explicit override file -> existing exported resume PDF from the
 * project's private storage -> render the resume document with the project's
 * renderer -> uploaded CV base PDF -> render pasted CV text.
 */
export async function prepareCvAttachment(options: PrepareCvOptions): Promise<CvAttachment> {
  const { profile, cvDir, cvObjectsDir } = options;
  fs.mkdirSync(cvDir, { recursive: true, mode: 0o700 });

  if (options.overridePath) {
    const resolved = path.resolve(options.overridePath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      throw new MissingCvError(`CV file not found: ${resolved}`);
    }
    const bytes = fs.readFileSync(resolved);
    if (bytes.length === 0) throw new MissingCvError(`CV file is empty: ${resolved}`);
    const hash = sha256(bytes);
    const target = path.join(cvDir, `custom-${shortHash(bytes)}${path.extname(resolved) || ".pdf"}`);
    writePrivateFile(target, bytes);
    return {
      kind: "custom",
      path: target,
      sha256: hash,
      label: path.basename(resolved),
    };
  }

  const documents = profile.resumeDocuments;
  const chosenDoc = options.documentId
    ? documents.find((doc) => doc.id === options.documentId)
    : documents[0];
  if (options.documentId && !chosenDoc) {
    throw new MissingCvError(`Resume document ${options.documentId} was not found for this account.`);
  }

  if (chosenDoc) {
    const existingExport = profile.pdfExports.find(
      (row) =>
        row.documentId === chosenDoc.id &&
        row.documentVersion === chosenDoc.currentVersion &&
        row.templateId === chosenDoc.templateId,
    );
    if (existingExport) {
      const stored = readStorageObject(cvObjectsDir, profile.ownerUserId, existingExport.objectKey);
      if (stored && isPdf(stored)) {
        const bytes = new Uint8Array(stored);
        const target = path.join(
          cvDir,
          `resume-${chosenDoc.id}-v${chosenDoc.currentVersion}-${shortHash(bytes)}.pdf`,
        );
        writePrivateFile(target, bytes);
        return {
          kind: "resume_pdf",
          path: target,
          sha256: sha256(bytes),
          label: chosenDoc.title.trim() || `resume-${chosenDoc.id}.pdf`,
          documentId: chosenDoc.id,
          version: chosenDoc.currentVersion,
        };
      }
    }

    const data = parseResumeData(chosenDoc.data);
    const candidateName = data.basics.name.trim();
    if (!candidateName) {
      throw new MissingCvError("Resume document has no candidate name; add a name before exporting a PDF.");
    }
    const html = buildResumeHtml(data);
    const rendered = options.renderer
      ? await options.renderer.render({ html, language: chosenDoc.language })
      : await renderWithSharedChromium(html, chosenDoc.language);
    const bytes = new Uint8Array(rendered);
    if (!isPdf(bytes)) {
      throw new MissingCvError("Resume PDF renderer did not produce a PDF document.");
    }
    const target = path.join(
      cvDir,
      `resume-${chosenDoc.id}-v${chosenDoc.currentVersion}-${shortHash(bytes)}.pdf`,
    );
    writePrivateFile(target, bytes);
    return {
      kind: "resume_pdf",
      path: target,
      sha256: sha256(bytes),
      label: chosenDoc.title.trim() || `resume-${chosenDoc.id}.pdf`,
      documentId: chosenDoc.id,
      version: chosenDoc.currentVersion,
    };
  }

  const cvBase = profile.cvBase;
  if (!cvBase) {
    throw new MissingCvError(
      "No CV found for this account. Upload/paste a CV or create a resume document in the website first.",
    );
  }

  if (cvBase.originalObjectKey) {
    const stored = readStorageObject(cvObjectsDir, profile.ownerUserId, cvBase.originalObjectKey);
    if (stored && isPdf(stored)) {
      const bytes = new Uint8Array(stored);
      const target = path.join(cvDir, `cvbase-v${cvBase.version}-${shortHash(bytes)}.pdf`);
      writePrivateFile(target, bytes);
      return {
        kind: "cv_upload",
        path: target,
        sha256: sha256(bytes),
        label: `cv-v${cvBase.version}.pdf`,
        version: cvBase.version,
      };
    }
  }

  if (!cvBase.content.trim()) {
    throw new MissingCvError("The base CV has no text content to render.");
  }
  const html = buildPlainCvHtml(profile.name, cvBase.content, cvBase.language);
  const rendered = options.renderer
    ? await options.renderer.render({ html, language: cvBase.language })
    : await renderWithSharedChromium(html, cvBase.language);
  const bytes = new Uint8Array(rendered);
  if (!isPdf(bytes)) {
    throw new MissingCvError("CV PDF renderer did not produce a PDF document.");
  }
  const target = path.join(cvDir, `cvbase-render-v${cvBase.version}-${shortHash(bytes)}.pdf`);
  writePrivateFile(target, bytes);
  return {
    kind: "cv_text_render",
    path: target,
    sha256: sha256(bytes),
    label: `cv-v${cvBase.version}.pdf`,
    version: cvBase.version,
  };
}
