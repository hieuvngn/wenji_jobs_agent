import type { DraftClaim, DraftSkill } from "@/server/cv-tailoring/types";

/**
 * Single-column ATS HTML built from one approved tailored draft version
 * (FR-C4, spec §6A/§12A). Pure and deterministic: the same draft version,
 * listing language and identity always produce the same document, which is
 * what makes a PDF per draft version immutable in practice.
 *
 * Only `claims` are rendered. `blockedClaims` accepted on the input are
 * deliberately ignored: unsupported AI claims removed by the ticket-09 gate
 * must never reach an exported PDF (FR-C2A). Untraceable candidate edits are
 * rendered only after the export service has checked the per-version
 * responsibility confirmation (FR-C2B).
 */

export type ExportLanguage = "vi" | "en";

export type ExportIdentity = {
  name?: string | null;
  headline?: string | null;
  email?: string | null;
};

export type BuildAtsHtmlInput = {
  language: ExportLanguage;
  identity: ExportIdentity;
  /** Listing title/company fill the headline locally when identity has none. */
  listing?: { title?: string | null; company?: string | null } | null;
  claims: DraftClaim[];
  skills: DraftSkill[];
  blockedClaims?: unknown;
};

const HEADINGS: Record<
  ExportLanguage,
  Record<"summary" | "experience" | "projects" | "skills" | "education", string>
> = {
  vi: {
    summary: "Tóm tắt",
    experience: "Kinh nghiệm",
    projects: "Dự án",
    skills: "Kỹ năng",
    education: "Học vấn",
  },
  en: {
    summary: "Summary",
    experience: "Experience",
    projects: "Projects",
    skills: "Skills",
    education: "Education",
  },
};

/** Canonical section order for one tailored CV (summary first, skills before education). */
const SECTION_ORDER = ["summary", "experience", "projects", "skills", "education"] as const;
export type AtsSection = (typeof SECTION_ORDER)[number];

export function sectionHeading(language: ExportLanguage, section: AtsSection): string {
  return HEADINGS[language][section];
}

export const ATS_SECTION_ORDER: readonly AtsSection[] = SECTION_ORDER;

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sectionClaims(claims: DraftClaim[], section: (typeof SECTION_ORDER)[number]): DraftClaim[] {
  return claims.filter((claim) => claim.section === section);
}

export function buildAtsHtml(input: BuildAtsHtmlInput): string {
  const { language, identity, listing } = input;
  const headings = HEADINGS[language];
  const name = identity.name?.trim() || listing?.title?.trim() || "CV";
  const headline =
    identity.headline?.trim() ||
    [listing?.title, listing?.company].filter(Boolean).join(" — ") ||
    "";
  const contactParts = [identity.email?.trim()].filter(Boolean) as string[];

  const sections: string[] = [];
  for (const section of SECTION_ORDER) {
    if (section === "skills") {
      const skillClaims = sectionClaims(input.claims, "skills").map((claim) => claim.text.trim()).filter(Boolean);
      const skillLabels = input.skills.map((skill) => skill.label.trim()).filter(Boolean);
      const items = [...new Set([...skillClaims, ...skillLabels])];
      if (items.length === 0) continue;
      const body = items.map((item) => `<div class="skill-item">${escapeHtml(item)}</div>`).join("\n");
      sections.push(
        `<section class="section"><div class="section-title">${headings.skills}</div>\n${body}\n</section>`,
      );
      continue;
    }
    const claims = sectionClaims(input.claims, section)
      .map((claim) => claim.text.trim())
      .filter(Boolean);
    if (claims.length === 0) continue;
    const body =
      section === "summary"
        ? claims.map((text) => `<p class="summary-text">${escapeHtml(text)}</p>`).join("\n")
        : `<ul>\n${claims.map((text) => `<li>${escapeHtml(text)}</li>`).join("\n")}\n</ul>`;
    sections.push(
      `<section class="section"><div class="section-title">${headings[section]}</div>\n${body}\n</section>`,
    );
  }

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(name)} — CV</title>
<style>
  @page { margin: 0.6in; }
  * { margin: 0; padding: 0; box-sizing: border-box; font-variant-ligatures: none; font-feature-settings: "liga" 0, "dlig" 0; }
  body { font-family: "Liberation Sans", "Helvetica Neue", Arial, "DejaVu Sans", sans-serif; font-size: 11px; line-height: 1.5; color: #1a1a2e; }
  .header { margin-bottom: 20px; }
  .header h1 { font-size: 24px; font-weight: 700; margin-bottom: 6px; line-height: 1.2; }
  .header-title { font-size: 14px; font-weight: 600; color: #2c3e50; margin-bottom: 8px; line-height: 1.2; }
  .contact-row { font-size: 10.5px; line-height: 1.6; color: #555; }
  .section { margin-bottom: 16px; }
  .section-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #2c3e50; border-bottom: 1px solid #2c3e50; padding-bottom: 3px; margin-bottom: 10px; line-height: 1.2; }
  .summary-text { font-size: 11px; line-height: 1.7; color: #2f2f2f; }
  .skill-item { font-size: 10.5px; line-height: 1.6; color: #333; margin-bottom: 3px; }
  ul { padding-left: 18px; }
  li { font-size: 10.5px; line-height: 1.6; color: #333; margin-bottom: 3px; }
</style>
</head>
<body>
<header class="header">
<h1>${escapeHtml(name)}</h1>
${headline ? `<div class="header-title">${escapeHtml(headline)}</div>` : ""}
${contactParts.length ? `<div class="contact-row">${escapeHtml(contactParts.join(" | "))}</div>` : ""}
</header>
${sections.join("\n")}
</body>
</html>
`;
}
