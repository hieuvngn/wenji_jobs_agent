import type { ExportLanguage } from "./ats-html";

/**
 * PdfRenderer seam (spec §12A, CvTailoring + PdfRenderer). The export
 * service owns gating, ATS readback verification, private storage and the
 * per-version PDF record; a renderer only turns the approved HTML into PDF
 * bytes. Production uses Playwright/Chromium; unit tests inject a fake that
 * emits a real text-layer PDF.
 */
export type PdfRenderer = {
  /** `language` is document metadata; the HTML already carries its own lang/CSS. */
  render(input: { html: string; language: string }): Promise<Uint8Array>;
};

/** Extracts the text layer of a rendered PDF for ATS readback verification. */
export type PdfTextExtractor = (bytes: Uint8Array) => Promise<string>;

export type PdfExportView = {
  id: string;
  draftId: string;
  draftVersion: number;
  language: ExportLanguage;
  objectKey: string;
  contentHash: string;
  byteSize: number;
  createdAt: Date;
};

export type CvPdfExportErrorCode =
  | "NOT_FOUND"
  | "EXPORT_BLOCKED"
  | "RENDER_FAILED"
  | "ATS_CHECK_FAILED"
  | "INVALID_DRAFT";

export class CvPdfExportError extends Error {
  constructor(
    readonly code: CvPdfExportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CvPdfExportError";
  }
}
