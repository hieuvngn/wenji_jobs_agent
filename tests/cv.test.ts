import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultResumeData } from "@/lib/resume/default";
import { MissingCvError } from "../src/errors";
import { prepareCvAttachment, readStorageObject } from "../src/integration/cv";
import { makeProfile, makeTempDir } from "./helpers";

function fakeRenderer(output = "%PDF-1.4\nrendered\n") {
  const calls: Array<{ html: string; language: string }> = [];
  return {
    calls,
    render: async (input: { html: string; language: string }) => {
      calls.push(input);
      return new TextEncoder().encode(output);
    },
  };
}

function writeStorage(file: string, contents: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

describe("CV preparation", () => {
  it("copies an explicit override CV file privately with its sha256", async () => {
    const dir = makeTempDir();
    const source = path.join(dir, "my-cv.pdf");
    const bytes = "%PDF-1.4 custom cv\n";
    fs.writeFileSync(source, bytes);
    const attachment = await prepareCvAttachment({
      profile: makeProfile(),
      cvDir: path.join(dir, "cv"),
      cvObjectsDir: path.join(dir, "storage"),
      overridePath: source,
    });
    expect(attachment.kind).toBe("custom");
    expect(attachment.label).toBe("my-cv.pdf");
    expect(attachment.sha256).toBe(crypto.createHash("sha256").update(bytes).digest("hex"));
    expect(fs.readFileSync(attachment.path, "utf8")).toBe(bytes);
    expect(fs.statSync(attachment.path).mode & 0o777).toBe(0o600);
  });

  it("reuses an existing exported resume PDF from project object storage without rendering", async () => {
    const dir = makeTempDir();
    const owner = "33333333-3333-4333-8333-333333333333";
    const key = `${owner}/resume-pdf/doc-1/v1/export.pdf`;
    const storageRoot = path.join(dir, "storage");
    writeStorage(path.join(storageRoot, key), "%PDF-1.4 exported resume\n");
    const renderer = fakeRenderer();
    const profile = makeProfile({
      resumeDocuments: [
        {
          id: "doc-1",
          title: "CV Kế toán",
          language: "vi",
          templateId: "onyx",
          currentVersion: 1,
          updatedAt: "2026-12-18T00:00:00.000Z",
          data: defaultResumeData({ name: "Nguyễn Văn A" }),
        },
      ],
      pdfExports: [{ documentId: "doc-1", documentVersion: 1, templateId: "onyx", objectKey: key }],
    });
    const attachment = await prepareCvAttachment({
      profile,
      cvDir: path.join(dir, "cv"),
      cvObjectsDir: storageRoot,
      renderer,
    });
    expect(attachment.kind).toBe("resume_pdf");
    expect(attachment.documentId).toBe("doc-1");
    expect(attachment.version).toBe(1);
    expect(attachment.label).toBe("CV Kế toán");
    expect(renderer.calls).toHaveLength(0);
    expect(fs.readFileSync(attachment.path, "utf8")).toContain("exported resume");
  });

  it("renders the latest resume document with the project's HTML renderer when no PDF export exists", async () => {
    const dir = makeTempDir();
    const renderer = fakeRenderer();
    const profile = makeProfile({
      resumeDocuments: [
        {
          id: "doc-1",
          title: "CV chính",
          language: "vi",
          templateId: "onyx",
          currentVersion: 2,
          updatedAt: "2026-12-18T00:00:00.000Z",
          data: defaultResumeData({ name: "Nguyễn Văn A", email: "a@example.com", headline: "Kế toán" }),
        },
      ],
      pdfExports: [],
    });
    const attachment = await prepareCvAttachment({
      profile,
      cvDir: path.join(dir, "cv"),
      cvObjectsDir: path.join(dir, "storage"),
      renderer,
    });
    expect(attachment.kind).toBe("resume_pdf");
    expect(attachment.version).toBe(2);
    expect(renderer.calls).toHaveLength(1);
    expect(renderer.calls[0]!.html).toContain("Nguyễn Văn A");
    expect(renderer.calls[0]!.html).toContain("a@example.com");
    expect(fs.readFileSync(attachment.path).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("rejects a renderer that does not produce a PDF", async () => {
    const dir = makeTempDir();
    const profile = makeProfile({
      resumeDocuments: [
        {
          id: "doc-1",
          title: "CV",
          language: "vi",
          templateId: "onyx",
          currentVersion: 1,
          updatedAt: "2026-12-18T00:00:00.000Z",
          data: defaultResumeData({ name: "Nguyễn Văn A" }),
        },
      ],
    });
    await expect(
      prepareCvAttachment({
        profile,
        cvDir: path.join(dir, "cv"),
        cvObjectsDir: path.join(dir, "storage"),
        renderer: fakeRenderer("not a pdf"),
      }),
    ).rejects.toBeInstanceOf(MissingCvError);
  });

  it("uses the uploaded CV base PDF when available and falls back to rendering CV text", async () => {
    const dir = makeTempDir();
    const owner = "33333333-3333-4333-8333-333333333333";
    const storageRoot = path.join(dir, "storage");
    const key = `${owner}/cv/original.pdf`;
    writeStorage(path.join(storageRoot, key), "%PDF-1.4 uploaded base\n");
    const uploaded = await prepareCvAttachment({
      profile: makeProfile({
        resumeDocuments: [],
        cvBase: {
          id: "cv1",
          version: 2,
          kind: "pdf",
          content: "text",
          language: "vi",
          originalObjectKey: key,
        },
      }),
      cvDir: path.join(dir, "cv"),
      cvObjectsDir: storageRoot,
    });
    expect(uploaded.kind).toBe("cv_upload");
    expect(uploaded.version).toBe(2);

    const renderer = fakeRenderer();
    const rendered = await prepareCvAttachment({
      profile: makeProfile({
        resumeDocuments: [],
        cvBase: {
          id: "cv1",
          version: 3,
          kind: "text",
          content: "Nguyễn <Văn> A\nKế toán 5 năm",
          language: "vi",
          originalObjectKey: null,
        },
      }),
      cvDir: path.join(dir, "cv"),
      cvObjectsDir: storageRoot,
      renderer,
    });
    expect(rendered.kind).toBe("cv_text_render");
    expect(rendered.label).toBe("cv-v3.pdf");
    expect(renderer.calls[0]!.html).toContain("Nguyễn &lt;Văn&gt; A");
  });

  it("throws MissingCvError when the profile has no CV at all", async () => {
    const dir = makeTempDir();
    await expect(
      prepareCvAttachment({
        profile: makeProfile({ resumeDocuments: [], cvBase: null, cvText: null }),
        cvDir: path.join(dir, "cv"),
        cvObjectsDir: path.join(dir, "storage"),
      }),
    ).rejects.toBeInstanceOf(MissingCvError);
  });

  it("blocks object storage traversal and other owners", () => {
    const dir = makeTempDir();
    const storageRoot = path.join(dir, "storage");
    writeStorage(path.join(storageRoot, "owner-a/doc.pdf"), "%PDF-1.4");
    expect(readStorageObject(storageRoot, "owner-a", "owner-a/doc.pdf")).not.toBeNull();
    expect(readStorageObject(storageRoot, "owner-a", "owner-a/../owner-b/doc.pdf")).toBeNull();
    expect(readStorageObject(storageRoot, "owner-a", "owner-b/doc.pdf")).toBeNull();
    expect(readStorageObject(storageRoot, "owner-a", "/etc/passwd")).toBeNull();
  });
});
