import type {
  AnySection,
  EducationItem,
  ExperienceItem,
  ResumeData,
  SectionItem,
  SectionType,
} from "./schema";
import {
  fontStack,
  resolveSection,
  resolveSectionTitle,
  resumeFallbackName,
  sectionTypeOf,
} from "./schema";
import { templateMeta, type TemplateDesign } from "./templates";
import { entryPrimaryText } from "./default";
import type { EditKind } from "./edit-path";

/**
 * Self-contained HTML rendering of a resume document — the single source
 * for both the builder's Live Preview (iframe `srcDoc`) and the exported
 * PDF (Playwright renders this exact string with JS disabled, mirroring
 * `buildAtsHtml`). Upstream Reactive Resume renders preview and PDF from
 * one React tree through Forme; here one HTML string serves both so what
 * the candidate sees is what prints. `buildResumeFragment` exposes the
 * same document as reusable `{ style, body }` parts (template design
 * markers travel in `body`); `buildResumeHtml` composes the full document
 * from that fragment.
 *
 * Plain-text descriptions (no TipTap HTML) are escaped and turned into
 * paragraphs/lists: blank line = new paragraph, lines starting with
 * "- " or "• " become bullets.
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeColor(value: string, fallback: string): string {
  const candidate = value.trim();
  if (
    /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(candidate) ||
    /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/i.test(candidate) ||
    /^[a-z]+$/i.test(candidate)
  ) {
    return candidate;
  }
  return fallback;
}

function validPhotoUrl(url: string): string {
  const candidate = url.trim();
  if (candidate.length === 0 || candidate.length > 2_000_000) return "";
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(candidate)) return "";
  return candidate;
}

function safeHref(url: string): string {
  const candidate = url.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(candidate)) return candidate;
  return "";
}

/** Parse a hex/rgb colour into sRGB components, or null for named colours. */
function parseColorComponents(value: string): [number, number, number] | null {
  const candidate = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(candidate);
  if (hex) {
    const digits = hex[1]!.length === 3 ? hex[1]!.split("").map((ch) => ch + ch).join("") : hex[1]!;
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,[^)]*)?\)$/i.exec(candidate);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

/** White on dark backgrounds, dark ink on light ones, by WCAG contrast ratio. */
function readableTextOn(backgroundColor: string): string {
  const rgb = parseColorComponents(backgroundColor);
  if (!rgb) return "#fff";
  const linear = rgb.map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  const contrastWhite = 1.05 / (luminance + 0.05);
  const contrastBlack = (luminance + 0.05) / 0.05;
  return contrastWhite >= contrastBlack ? "#fff" : "#111111";
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function paragraphsToHtml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const blocks: string[] = [];
  for (const paragraph of trimmed.split(/\n{2,}/)) {
    const lines = paragraph.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    // Group consecutive bullet lines into a list; other lines stay in a paragraph.
    let textBuffer: string[] = [];
    let bulletBuffer: string[] = [];
    const flushText = () => {
      if (textBuffer.length > 0) {
        blocks.push(`<p>${textBuffer.map((line) => escapeHtml(line)).join("<br>")}</p>`);
        textBuffer = [];
      }
    };
    const flushBullets = () => {
      if (bulletBuffer.length > 0) {
        blocks.push(`<ul>${bulletBuffer.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`);
        bulletBuffer = [];
      }
    };
    for (const line of lines) {
      if (line.startsWith("- ") || line.startsWith("• ")) {
        flushText();
        bulletBuffer.push(line.slice(2).trim());
      } else {
        flushBullets();
        textBuffer.push(line);
      }
    }
    flushText();
    flushBullets();
  }
  return blocks.join("\n");
}

type Ctx = {
  data: ResumeData;
  editable: boolean;
  locale: string;
  primary: string;
  textColor: string;
  background: string;
  design: TemplateDesign;
  levelType: string;
  entryLayout: string;
  entryLead: string;
  entryAccent: string;
  hideLinkUnderline: boolean;
};

function editAttrs(ctx: Ctx, path: string, kind: EditKind = "text"): string {
  return ctx.editable ? ` data-rpath="${escapeHtml(path)}" data-edit-kind="${kind}"` : "";
}

function linkHtml(url: string, label: string, ctx: Ctx, path?: string): string {
  const href = safeHref(url);
  const text = label.trim() || url.trim();
  if (!text) return "";
  const attrs = path ? editAttrs(ctx, path) : "";
  if (!href) {
    return attrs ? `<span${attrs}>${escapeHtml(text)}</span>` : escapeHtml(text);
  }
  const style = ctx.hideLinkUnderline ? ' style="text-decoration:none"' : "";
  return `<a href="${escapeHtml(href)}"${style}${attrs}>${escapeHtml(text)}</a>`;
}

/** Wrap plain text in an edit span only when the preview is in edit mode. */
function textHtml(text: string, path: string, ctx: Ctx, className?: string): string {
  if (!ctx.editable) return escapeHtml(text);
  const cls = className ? ` class="${className}"` : "";
  return `<span${cls}${editAttrs(ctx, path)}>${escapeHtml(text)}</span>`;
}

function levelHtml(level: number, ctx: Ctx): string {
  if (ctx.levelType === "hidden" || level <= 0) return "";
  const filled = Math.round(clamp(level, 0, 5, 0));
  if (ctx.levelType === "progress-bar") {
    return `<span class="lvlbar"><span class="lvlbar-fill" style="width:${(filled / 5) * 100}%"></span></span>`;
  }
  if (ctx.levelType === "rectangle" || ctx.levelType === "rectangle-full") {
    const boxes = Array.from({ length: 5 }, (_, index) =>
      `<span class="lvlbox${index < filled ? " on" : ""}"></span>`,
    ).join("");
    return `<span class="lvlrect${ctx.levelType === "rectangle-full" ? " full" : ""}">${boxes}</span>`;
  }
  const glyph = ctx.levelType === "square" ? ["■", "□"] : ["●", "○"];
  const marks = Array.from({ length: 5 }, (_, index) =>
    index < filled ? `<span class="lv on">${glyph[0]}</span>` : `<span class="lv">${glyph[1]}</span>`,
  ).join("");
  return `<span class="lvlmarks">${marks}</span>`;
}

function websiteLine(
  item: { website: { url: string; label: string } },
  ctx: Ctx,
  itemPath: (field: string) => string,
): string {
  const path = itemPath(item.website.label.trim() ? "website.label" : "website.url");
  const link = linkHtml(item.website.url, item.website.label, ctx, path);
  return link ? `<div class="weblink">${link}</div>` : "";
}

type HeaderParts = {
  lead: string;
  secondary: string;
  date: string;
  location: string;
  leadPath?: string;
  secondaryPath?: string;
  datePath?: string;
  locationPath?: string;
};

function headerBit(text: string, path: string | undefined, ctx: Ctx, className?: string): string {
  const cls = className ? ` class="${className}"` : "";
  const attrs = path ? editAttrs(ctx, path) : "";
  return `<span${cls}${attrs}>${escapeHtml(text)}</span>`;
}

function entryHeader(parts: HeaderParts, ctx: Ctx): string {
  const metaParts = [
    { text: parts.secondary, path: parts.secondaryPath },
    { text: parts.location, path: parts.locationPath },
  ].filter((part) => part.text.trim());
  const meta = metaParts.map((part) => part.text).join(" · ");
  const accentClass = ctx.entryAccent !== "none" ? ` accent-${ctx.entryAccent}` : "";
  const lead = headerBit(parts.lead, parts.leadPath, ctx, "eh-lead");
  const date = parts.date.trim()
    ? headerBit(parts.date, parts.datePath, ctx, "eh-date")
    : "";
  const sub = meta
    ? `<div class="eh-sub">${metaParts.map((part) => headerBit(part.text, part.path, ctx)).join(" · ")}</div>`
    : "";
  if (ctx.entryLayout === "inline") {
    const bits = [
      { text: parts.lead, class: "eh-lead", path: parts.leadPath },
      ...metaParts.map((part) => ({ text: part.text, class: "eh-meta", path: part.path })),
      { text: parts.date, class: "eh-meta", path: parts.datePath },
    ].filter((bit) => bit.text.trim());
    return `<div class="eh inline${accentClass}">${bits
      .map((bit) => headerBit(bit.text, bit.path, ctx, bit.class))
      .join("")}</div>`;
  }
  if (ctx.entryLayout === "compact") {
    const leadRow = [
      { text: parts.lead, class: "eh-lead", path: parts.leadPath },
      { text: parts.date, class: "eh-date", path: parts.datePath },
    ].filter((bit) => bit.text.trim());
    return `<div class="eh compact${accentClass}"><div class="eh-row">${leadRow
      .map((bit) => headerBit(bit.text, bit.path, ctx, bit.class))
      .join("")}</div>${sub}</div>`;
  }
  if (ctx.entryLayout === "date-column") {
    const dateColumn = parts.date.trim()
      ? headerBit(parts.date, parts.datePath, ctx, "eh-date eh-col-date")
      : "";
    return `<div class="eh date-column${accentClass}">${dateColumn}<div class="eh-col-body"><div class="eh-row">${lead}</div>${sub}</div></div>`;
  }
  if (ctx.entryLayout === "eyebrow") {
    const eyebrow = meta
      ? `<div class="eh-eyebrow">${metaParts
          .map((part) => headerBit(part.text, part.path, ctx))
          .join(" · ")}</div>`
      : "";
    return `<div class="eh eyebrow${accentClass}">${eyebrow}<div class="eh-row">${lead}${date}</div></div>`;
  }
  return `<div class="eh${accentClass}"><div class="eh-row">${lead}${date}</div>${sub}</div>`;
}

function itemToHtml(
  type: string,
  item: SectionItem,
  ctx: Ctx,
  sectionId: string,
  keywordLayout: "inline" | "list" = ctx.design.skillsLayoutDefault,
): string {
  const itemPath = (field: string) => `item.${sectionId}.${item.id}.${field}`;
  const rolePath = (roleId: string, field: string) => `role.${sectionId}.${item.id}.${roleId}.${field}`;
  const desc = (text: string, path?: string) => {
    const html = paragraphsToHtml(text);
    if (!html) return "";
    return ctx.editable && path ? `<div${editAttrs(ctx, path, "multiline")}>${html}</div>` : html;
  };
  switch (type) {
    case "experience": {
      const it = item as ExperienceItem;
      const leadOrg = ctx.entryLead === "organization";
      const header = entryHeader(
        {
          lead: leadOrg ? it.company : it.position,
          secondary: leadOrg ? it.position : it.company,
          date: it.period,
          location: it.location,
          leadPath: itemPath(leadOrg ? "company" : "position"),
          secondaryPath: itemPath(leadOrg ? "position" : "company"),
          datePath: itemPath("period"),
          locationPath: itemPath("location"),
        },
        ctx,
      );
      const roles = it.roles
        .filter((role) => role.position.trim() || role.description.trim())
        .map((role) => {
          const period = role.period.trim()
            ? ` <span class="eh-meta">(${textHtml(role.period, rolePath(role.id, "period"), ctx)})</span>`
            : "";
          return `<div class="role"><span class="role-pos"${ctx.editable ? editAttrs(ctx, rolePath(role.id, "position")) : ""}>${escapeHtml(role.position)}</span>${period}${desc(role.description, rolePath(role.id, "description"))}</div>`;
        })
        .join("\n");
      return `<div class="item">${header}${websiteLine(it, ctx, itemPath)}${desc(it.description, itemPath("description"))}${roles}</div>`;
    }
    case "education": {
      const it = item as EducationItem;
      const leadOrg = ctx.entryLead === "organization";
      const degree = [it.degree, it.area].filter((part) => part.trim()).join(", ");
      const header = entryHeader(
        {
          lead: leadOrg ? it.school : degree || it.school,
          secondary: [leadOrg ? degree : it.school, it.grade].filter((part) => part.trim()).join(" · "),
          date: it.period,
          location: it.location,
          leadPath: leadOrg ? itemPath("school") : undefined,
          datePath: itemPath("period"),
          locationPath: itemPath("location"),
        },
        ctx,
      );
      return `<div class="item">${header}${websiteLine(it, ctx, itemPath)}${desc(it.description, itemPath("description"))}</div>`;
    }
    case "projects": {
      const it = item as SectionItem<"projects">;
      const header = entryHeader(
        { lead: it.name, secondary: "", date: it.period, location: "", leadPath: itemPath("name"), datePath: itemPath("period") },
        ctx,
      );
      return `<div class="item">${header}${websiteLine(it, ctx, itemPath)}${desc(it.description, itemPath("description"))}</div>`;
    }
    case "volunteer": {
      const it = item as SectionItem<"volunteer">;
      const header = entryHeader(
        {
          lead: it.organization,
          secondary: "",
          date: it.period,
          location: it.location,
          leadPath: itemPath("organization"),
          datePath: itemPath("period"),
          locationPath: itemPath("location"),
        },
        ctx,
      );
      return `<div class="item">${header}${websiteLine(it, ctx, itemPath)}${desc(it.description, itemPath("description"))}</div>`;
    }
    case "skills": {
      const it = item as SectionItem<"skills">;
      const level = levelHtml(it.level, ctx);
      const prof = it.proficiency.trim()
        ? `<span class="eh-meta"> — ${textHtml(it.proficiency, itemPath("proficiency"), ctx)}</span>`
        : "";
      const keywords = it.keywords.filter((keyword) => keyword.trim());
      const attributes = editAttrs(ctx, itemPath("keywords"), "keywords");
      const kw = keywords.length
        ? keywordLayout === "list"
          ? `<ul${ctx.editable ? attributes : ""}>${keywords.map((keyword) => `<li>${escapeHtml(keyword)}</li>`).join("")}</ul>`
          : `<div class="keywords"${ctx.editable ? attributes : ""}>${escapeHtml(keywords.join(" · "))}</div>`
        : "";
      const name = textHtml(it.name, itemPath("name"), ctx);
      // Gengar (`skillLevelAfterName` upstream): level marks right after the name, before proficiency/keywords.
      if (ctx.design.skillsPresentation === "after-name") {
        return `<div class="item skill skill-level-after-name">${name} ${level}${prof}${kw}</div>`;
      }
      return `<div class="item skill">${name}${prof} ${level}${kw}</div>`;
    }
    case "languages": {
      const it = item as SectionItem<"languages">;
      const level = levelHtml(it.level, ctx);
      const fluency = it.fluency.trim()
        ? `<span class="eh-meta"> — ${textHtml(it.fluency, itemPath("fluency"), ctx)}</span>`
        : "";
      return `<div class="item skill">${textHtml(it.language, itemPath("language"), ctx)}${fluency} ${level}</div>`;
    }
    case "profiles": {
      const it = item as SectionItem<"profiles">;
      const label = [it.network, it.username].filter((part) => part.trim()).join(" · ");
      const path = itemPath(it.website.label.trim() ? "website.label" : "website.url");
      const link = linkHtml(it.website.url, it.website.label || it.website.url || label, ctx, path);
      return `<div class="item profile">${link || escapeHtml(label)}</div>`;
    }
    case "interests": {
      const it = item as SectionItem<"interests">;
      const keywords = it.keywords.filter((keyword) => keyword.trim()).join(" · ");
      const name = textHtml(it.name, itemPath("name"), ctx);
      if (!keywords) return `<div class="item skill">${name}</div>`;
      const keywordInner = ctx.editable
        ? `<span${editAttrs(ctx, itemPath("keywords"), "keywords")}>${escapeHtml(keywords)}</span>`
        : escapeHtml(keywords);
      return `<div class="item skill">${name}<span class="eh-meta"> — ${keywordInner}</span></div>`;
    }
    case "awards":
    case "certifications":
    case "publications": {
      const it = item as SectionItem<"awards">;
      const secondary =
        type === "awards"
          ? { text: (item as SectionItem<"awards">).awarder, field: "awarder" }
          : type === "certifications"
            ? { text: (item as SectionItem<"certifications">).issuer, field: "issuer" }
            : { text: (item as SectionItem<"publications">).publisher, field: "publisher" };
      const header = entryHeader(
        {
          lead: it.title,
          secondary: secondary.text,
          date: it.date,
          location: "",
          leadPath: itemPath("title"),
          secondaryPath: itemPath(secondary.field),
          datePath: itemPath("date"),
        },
        ctx,
      );
      return `<div class="item">${header}${websiteLine(it, ctx, itemPath)}${desc(it.description, itemPath("description"))}</div>`;
    }
    case "references": {
      const it = item as SectionItem<"references">;
      const header = entryHeader(
        {
          lead: it.name,
          secondary: it.position,
          date: it.phone,
          location: "",
          leadPath: itemPath("name"),
          secondaryPath: itemPath("position"),
          datePath: itemPath("phone"),
        },
        ctx,
      );
      return `<div class="item">${header}${websiteLine(it, ctx, itemPath)}${desc(it.description, itemPath("description"))}</div>`;
    }
    default:
      return "";
  }
}

function sectionToHtml(id: string, resolved: AnySection, ctx: Ctx): string {
  const section = resolved.section;
  if (section.hidden) return "";
  const type = sectionTypeOf(resolved);
  const heading = section.showHeading === false ? "" : resolveSectionTitle(section, type, ctx.locale);
  const alignClass = ctx.design.sectionHeadingLayout === "centered" ? " st-align-center" : "";
  const titleHtml = heading
    ? `<h2 class="sec-title st-${ctx.design.sectionTitleStyle}${alignClass}"${editAttrs(ctx, `section.${id}.title`)}>${escapeHtml(heading)}</h2>`
    : "";

  let body = "";
  if (resolved.kind === "summary") {
    body = paragraphsToHtml(resolved.section.content);
    if (!body) return "";
    if (ctx.editable) body = `<div${editAttrs(ctx, `section.${id}.content`, "multiline")}>${body}</div>`;
  } else {
    const items = resolved.section.items.filter(
      (item) => !item.hidden && entryPrimaryText(type, item) !== "",
    );
    if (items.length === 0) return "";
    const sectionOptions = resolved.section as { layout?: string; keywordLayout?: "inline" | "list" };
    const isSkillsInline =
      (resolved.kind === "builtin" && resolved.type === "skills" && sectionOptions.layout === "inline") ||
      (resolved.kind === "custom" && resolved.section.type === "skills" && sectionOptions.layout === "inline");
    let keywordLayout: "inline" | "list" = ctx.design.skillsLayoutDefault;
    if (resolved.kind === "builtin" && resolved.type === "skills") {
      keywordLayout = sectionOptions.keywordLayout ?? ctx.design.skillsLayoutDefault;
    }
    if (resolved.kind === "custom" && resolved.section.type === "skills") {
      keywordLayout = sectionOptions.keywordLayout ?? ctx.design.skillsLayoutDefault;
    }
    const itemsHtml = items.map((item) => itemToHtml(type, item, ctx, id, keywordLayout)).join("\n");
    const columns = clamp(section.columns ?? 1, 1, 6, 1);
    body = isSkillsInline
      ? `<div class="items-inline">${itemsHtml}</div>`
      : columns > 1
        ? `<div class="items" style="column-count:${Math.round(columns)}">${itemsHtml}</div>`
        : `<div class="items">${itemsHtml}</div>`;
  }

  const style: string[] = [];
  if (section.keepTogether) style.push("break-inside:avoid");
  if (section.startOnNewPage) style.push("break-before:page");
  const styleAttr = style.length ? ` style="${style.join(";")}"` : "";
  // Bronzor: heading sits in a label column beside the items under one top rule.
  if (ctx.design.sectionHeadingLayout === "side-label" && heading) {
    return `<section class="section sec-side-label"${styleAttr}><div class="sec-side-row">${titleHtml}<div class="sec-side-body">${body}</div></div></section>`;
  }
  return `<section class="section"${styleAttr}>${titleHtml}${body}</section>`;
}

function headerToHtml(data: ResumeData, ctx: Ctx, align: string): string {
  const basics = data.basics;
  const meta = templateMeta(data.metadata.template);
  const photoUrl = validPhotoUrl(basics.picture?.url ?? "");
  const photoCfg = meta.photo;
  const photoClass = `doc-photo photo-${photoCfg.placement} photo-${photoCfg.shape}${photoCfg.portrait ? " photo-portrait" : ""}`;
  const hasName = basics.name.trim().length > 0;
  const name = hasName ? basics.name : resumeFallbackName(ctx.locale);
  const contacts = [
    basics.email.trim() ? textHtml(basics.email.trim(), "basics.email", ctx) : "",
    basics.phone.trim() ? textHtml(basics.phone.trim(), "basics.phone", ctx) : "",
    basics.location.trim() ? textHtml(basics.location.trim(), "basics.location", ctx) : "",
    linkHtml(
      basics.website.url,
      basics.website.label,
      ctx,
      basics.website.label.trim() ? "basics.website.label" : "basics.website.url",
    ),
    ...basics.customFields
      .filter((field) => field.text.trim())
      .map(
        (field) =>
          linkHtml(field.link, field.text, ctx, `basics.custom.${field.id}.text`) ||
          textHtml(field.text, `basics.custom.${field.id}.text`, ctx),
      ),
  ].filter(Boolean);
  const headerBgClass =
    ctx.design.headerBackground === "primary"
      ? " hd-bg-primary"
      : ctx.design.headerBackground === "tint"
        ? " hd-bg-tint"
        : "";
  const contactsHtml =
    ctx.design.contactsLayout === "stacked"
      ? `<div class="contacts contacts-stacked">${contacts.map((contact) => `<span class="contact-item">${contact}</span>`).join("")}</div>`
      : `<div class="contacts">${contacts.join('<span class="sep">|</span>')}</div>`;
  const isFlex = photoCfg.placement === "left" || photoCfg.placement === "right";
  const alignCenterClass = (photoCfg.placement === "above" && photoCfg.align === "center") ? " photo-align-center" : "";
  const photoImgFixed = photoUrl ? `<img class="${photoClass}${alignCenterClass}" src="${escapeHtml(photoUrl)}" alt="">` : "";
  if (isFlex) {
    const body = `<div class="doc-header-body">
  <h1${hasName ? editAttrs(ctx, "basics.name") : ""}>${escapeHtml(name)}</h1>
  ${basics.headline.trim() ? `<div class="headline"${editAttrs(ctx, "basics.headline")}>${escapeHtml(basics.headline)}</div>` : ""}
  ${contacts.length ? contactsHtml : ""}
</div>`;
    return `<header class="doc-header align-${align}${headerBgClass} photo-flex photo-${photoCfg.placement}">
  ${photoImgFixed}
  ${body}
</header>`;
  }
  const abovePhoto = photoCfg.placement === "above" ? photoImgFixed : "";
  return `<header class="doc-header align-${align}${headerBgClass}">
  ${abovePhoto}
  <h1${hasName ? editAttrs(ctx, "basics.name") : ""}>${escapeHtml(name)}</h1>
  ${basics.headline.trim() ? `<div class="headline"${editAttrs(ctx, "basics.headline")}>${escapeHtml(basics.headline)}</div>` : ""}
  ${contacts.length ? contactsHtml : ""}
</header>`;
}

const FALLBACK_MAIN = ["summary", "experience", "education", "projects", "volunteer", "references", "profiles"];
const FALLBACK_SIDEBAR = ["skills", "certifications", "awards", "languages", "interests", "publications"];

export type RenderOptions = { editable?: boolean };

function createCtx(data: ResumeData, options: RenderOptions): Ctx {
  const { metadata } = data;
  const meta = templateMeta(metadata.template);
  const locale = metadata.page.locale || "vi-VN";
  const primary = safeColor(metadata.design.colors.primary, "#dc2626");
  const textColor = safeColor(metadata.design.colors.text, "#111111");
  const background = safeColor(metadata.design.colors.background, "#ffffff");
  const entry = metadata.design.entry ?? {
    layout: meta.design.entryLayoutDefault,
    lead: "organization",
    accent: meta.design.entryAccentDefault,
  };

  return {
    data,
    editable: options.editable === true,
    locale,
    primary,
    textColor,
    background,
    design: meta.design,
    levelType: metadata.design.level.type,
    entryLayout: entry.layout,
    entryLead: entry.lead,
    entryAccent: entry.accent,
    hideLinkUnderline: metadata.page.hideLinkUnderline,
  };
}

function buildResumeStyle(data: ResumeData, ctx: Ctx): string {
  const { metadata } = data;
  const { primary, textColor, background, design } = ctx;
  const bodyFont = fontStack(metadata.typography.body.fontFamily);
  const headingFont = fontStack(metadata.typography.heading.fontFamily);
  const bodySize = clamp(metadata.typography.body.fontSize, 6, 24, 11);
  const bodyLh = clamp(metadata.typography.body.lineHeight, 0.5, 4, 1.5);
  const bodyWeight = metadata.typography.body.fontWeights[0] ?? "400";
  const bodyBoldWeight =
    metadata.typography.body.fontWeights.length > 1
      ? (metadata.typography.body.fontWeights.at(-1) ?? "700")
      : "700";
  const headingSize = clamp(metadata.typography.heading.fontSize, 6, 24, 14);
  const headingLh = clamp(metadata.typography.heading.lineHeight, 0.5, 4, 1.5);
  const headingWeight = metadata.typography.heading.fontWeights.at(-1) ?? "700";
  const hyphenationCss = metadata.typography.hyphenation
    ? `  body { hyphens: auto; -webkit-hyphens: auto; overflow-wrap: break-word; }`
    : "";
  const marginX = clamp(metadata.page.marginX, 0, 100, 14);
  const marginY = clamp(metadata.page.marginY, 0, 100, 12);
  const gapX = clamp(metadata.page.gapX, 0, 72, 4);
  const gapY = clamp(metadata.page.gapY, 0, 72, 6);
  const pageSize = metadata.page.format === "letter" ? "letter portrait" : "A4 portrait";
  const rhythm = clamp(design.rhythm, 0.1, 10, 1);
  const gapYR = gapY * rhythm;
  const sidebarWidth = clamp(metadata.layout.sidebarWidth, 10, 50, 35);
  const onPrimary = readableTextOn(primary);

  const headerBgCss =
    design.headerBackground === "primary"
      ? [
          `  .hd-bg-primary { background: ${primary}; color: ${onPrimary}; padding: 10pt 12pt; border-radius: 4pt; }`,
          `  .hd-bg-primary a { color: ${onPrimary}; }`,
          `  .hd-bg-primary .headline { color: ${onPrimary}; }`,
        ].join("\n")
      : design.headerBackground === "tint"
        ? `  .hd-bg-tint { background: color-mix(in srgb, ${primary} 10%, ${background}); padding: 10pt 12pt; border-radius: 4pt; }`
        : "";
  const sidebarBgCss = (() => {
    switch (design.sidebarBackground) {
      case "primary":
        return [
          `  .sb-bg-primary { background: ${primary}; color: ${onPrimary}; }`,
          `  .sb-bg-primary a { color: ${onPrimary}; }`,
          `  .sb-bg-primary .sec-title { color: ${onPrimary}; border-color: ${onPrimary}; }`,
        ].join("\n");
      case "fixed": {
        const fixedColor = safeColor(design.sidebarFixedColor ?? primary, primary);
        const onFixed = readableTextOn(fixedColor);
        return [
          `  .sb-bg-fixed { background: ${fixedColor}; color: ${onFixed}; }`,
          `  .sb-bg-fixed a { color: ${onFixed}; }`,
          `  .sb-bg-fixed .sec-title { color: ${onFixed}; border-color: ${onFixed}; }`,
        ].join("\n");
      }
      case "tint":
        return `  .sb-bg-tint { background: color-mix(in srgb, ${primary} 7%, ${background}); }`;
      default:
        return `  .sb-bg-none { background: transparent; }`;
    }
  })();
  const sectionTitleCss = (() => {
    switch (design.sectionTitleStyle) {
      case "band":
        return `  .sec-title.st-band { background: ${primary}; color: ${background}; padding: 3pt 6pt; border-radius: 2pt; border-bottom: none; }`;
      case "bar":
        return `  .sec-title.st-bar { border-left: 3pt solid ${primary}; padding-left: 6pt; border-bottom: none; }`;
      case "plain":
        return `  .sec-title.st-plain { border-bottom: none; padding-bottom: 0; }`;
      default:
        return `  .sec-title.st-rule { border-bottom: 1pt solid ${primary}; padding-bottom: 2pt; }`;
    }
  })();
  const accentCss =
    design.pageAccent === "left-border"
      ? `  .accent-left-border { border-left: 4pt solid ${primary}; padding-left: 10pt; }`
      : "";
  const headingLayoutCss = [
    design.sectionHeadingLayout === "centered"
      ? `  .sec-title.st-align-center { text-align: center; }`
      : "",
    design.sectionHeadingLayout === "side-label"
      ? [
          `  .sec-side-label { border-top: 1pt solid ${primary}; padding-top: ${gapYR + 2}pt; }`,
          `  .sec-side-row { display: flex; gap: ${gapX + 10}pt; align-items: flex-start; }`,
          `  .sec-side-label .sec-title { width: ${sidebarWidth}%; flex-shrink: 0; border-bottom: none; padding-bottom: 0; margin-bottom: 0; }`,
          `  .sec-side-body { flex: 1; min-width: 0; }`,
        ].join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  const contactsCss =
    design.contactsLayout === "stacked"
      ? [
          `  .contacts-stacked { display: flex; flex-direction: column; gap: 2pt; }`,
          `  .contacts-stacked .contact-item { display: block; }`,
        ].join("\n")
      : "";

  return `  @page { size: ${pageSize}; margin: ${marginY}pt ${marginX}pt; }
  * { margin: 0; padding: 0; box-sizing: border-box; font-variant-ligatures: none; font-feature-settings: "liga" 0, "dlig" 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: ${bodyFont}; font-size: ${bodySize}pt; font-weight: ${bodyWeight}; line-height: ${bodyLh}; color: ${textColor}; background: ${background}; overflow-wrap: break-word; }
${hyphenationCss}
  @media screen { body { padding: ${marginY}pt ${marginX}pt; } }
  b, strong { font-weight: ${bodyBoldWeight}; }
  a { color: ${primary}; }
${accentCss}
  .doc-header { margin-bottom: ${Math.max(gapYR * 2, 10)}pt; }
  .doc-header.align-center { text-align: center; }
  .doc-header.photo-flex { display: flex; gap: 10pt; align-items: center; }
  .doc-header.photo-flex.photo-right { flex-direction: row-reverse; }
  .doc-header.photo-flex .doc-header-body { flex: 1; min-width: 0; }
  .doc-photo { object-fit: cover; display: block; }
  .doc-photo.photo-circle { border-radius: 50%; }
  .doc-photo.photo-rounded { border-radius: 4pt; }
  .doc-photo.photo-square { border-radius: 0; }
  .doc-photo.photo-above { width: 54pt; height: 54pt; margin: 0 0 6pt; }
  .doc-photo.photo-above.photo-portrait { width: 44pt; height: 54pt; }
  .doc-photo.photo-above.photo-align-center { margin-left: auto; margin-right: auto; }
  .doc-photo.photo-left, .doc-photo.photo-right { width: 54pt; height: 54pt; }
  .doc-photo.photo-left.photo-portrait, .doc-photo.photo-right.photo-portrait { width: 44pt; height: 54pt; }
  .doc-photo.photo-sidebar-top { width: 54pt; height: 54pt; margin-bottom: 10pt; }
  .doc-photo.photo-sidebar-top.photo-portrait { width: 44pt; height: 54pt; }
  .doc-header h1 { font-family: ${headingFont}; font-size: ${headingSize * 1.7}pt; font-weight: ${headingWeight}; line-height: ${headingLh}; margin-bottom: 3pt; }
  .headline { font-family: ${headingFont}; font-size: ${headingSize * 0.95}pt; color: ${primary}; margin-bottom: 4pt; }
  .contacts { font-size: ${bodySize * 0.92}pt; opacity: 0.85; overflow-wrap: anywhere; }
  .contacts .sep { margin: 0 5pt; opacity: 0.5; }
${contactsCss}
${headerBgCss}
  .cols { display: grid; column-gap: ${gapX + 10}pt; align-items: stretch; }
  .sidebar { min-width: 0; padding: 8pt 8pt; border-radius: 4pt; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  .main { min-width: 0; }
  .section { margin-bottom: ${gapYR * 2 + 4}pt; }
  .sec-title { font-family: ${headingFont}; font-size: ${Math.max(bodySize + 1.5, headingSize * 0.78)}pt; font-weight: ${headingWeight}; line-height: ${headingLh}; text-transform: uppercase; letter-spacing: 0.05em; color: ${primary}; border-bottom: 1pt solid ${primary}; padding-bottom: 2pt; margin-bottom: ${gapYR + 2}pt; }
${sectionTitleCss}
${headingLayoutCss}
${sidebarBgCss}
  .items .item { margin-bottom: ${gapYR + 3}pt; break-inside: avoid; }
  .items-inline .item { display: inline; }
  .items-inline .item + .item::before { content: " · "; }
  .eh-row { display: flex; justify-content: space-between; gap: 8pt; align-items: baseline; }
  .eh-lead { min-width: 0; font-family: ${headingFont}; font-weight: ${headingWeight}; font-size: ${bodySize * 1.08}pt; overflow-wrap: anywhere; }
  .eh.inline { display: flex; flex-wrap: wrap; gap: 4pt 8pt; align-items: baseline; }
  .eh-sub, .eh-meta { opacity: 0.75; font-size: ${bodySize * 0.94}pt; }
  .eh-date { white-space: nowrap; font-size: ${bodySize * 0.92}pt; opacity: 0.8; }
  .eh.date-column { display: flex; gap: 8pt; align-items: flex-start; }
  .eh-col-date { flex: 0 0 24%; max-width: 24%; white-space: normal; }
  .eh-col-body { flex: 1; min-width: 0; }
  .eh-eyebrow { font-family: ${headingFont}; font-size: ${bodySize * 0.82}pt; font-weight: 600; color: ${primary}; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 1pt; }
  .eh.accent-rule { border-bottom: 0.75pt solid ${primary}; padding-bottom: 2pt; }
  .eh.accent-bar { border-left: 2.5pt solid ${primary}; padding-left: 5pt; }
  .eh.accent-band { background: color-mix(in srgb, ${primary} 9%, ${background}); padding: 3pt 5pt; border-radius: 2pt; }
  .item p, .role p { margin-bottom: 2pt; }
  .item ul { padding-left: 12pt; margin: 1pt 0 3pt; }
  .role { margin-top: 4pt; }
  .role-pos { font-weight: ${bodyBoldWeight}; }
  .weblink { font-size: ${bodySize * 0.9}pt; margin: 1pt 0 2pt; overflow-wrap: anywhere; }
  .keywords { font-size: ${bodySize * 0.9}pt; opacity: 0.8; }
  .lvlmarks .lv { color: #b9c2bb; font-size: ${bodySize * 0.8}pt; }
  .lvlmarks .lv.on { color: ${primary}; }
  .lvlrect { display: inline-flex; gap: 1.5pt; vertical-align: middle; }
  .lvlbox { display: inline-block; width: 9pt; height: 3pt; background: #d5ddd7; border-radius: 1pt; }
  .lvlbox.on { background: ${primary}; }
  .lvlrect.full .lvlbox { height: 5pt; }
  .lvlbar { display: inline-block; width: 42pt; height: 4pt; background: #d5ddd7; border-radius: 2pt; vertical-align: middle; overflow: hidden; }
  .lvlbar-fill { display: block; height: 100%; background: ${primary}; }`;
}

function buildResumeBodyHtml(data: ResumeData, ctx: Ctx): string {
  const { metadata } = data;
  const meta = templateMeta(metadata.template);
  const sidebarWidth = clamp(metadata.layout.sidebarWidth, 10, 50, 35);
  const sidebarSide = metadata.layout.sidebarSide ?? meta.sidebarSide ?? "left";

  const pages = metadata.layout.pages.length > 0
    ? metadata.layout.pages
    : [{ fullWidth: false, main: FALLBACK_MAIN, sidebar: [...FALLBACK_SIDEBAR] }];

  const renderIds = (ids: string[]) =>
    ids
      .map((id) => ({ id, resolved: resolveSection(data, id) }))
      .filter((entry): entry is { id: string; resolved: AnySection } => entry.resolved !== null)
      .map((entry) => sectionToHtml(entry.id, entry.resolved, ctx))
      .filter(Boolean)
      .join("\n");

  const header = headerToHtml(data, ctx, meta.align);
  const pageBlocks = pages.map((page, pageIndex) => {
    const isFirstPage = pageIndex === 0;
    const mainHtml = renderIds(page.main);
    const sidebarPhotoUrl = isFirstPage && meta.photo.placement === "sidebar-top" ? validPhotoUrl(data.basics.picture?.url ?? "") : "";
    const sidebarPhoto = sidebarPhotoUrl ? `<img class="doc-photo photo-sidebar-top photo-${meta.photo.shape}${meta.photo.portrait ? " photo-portrait" : ""}" src="${escapeHtml(sidebarPhotoUrl)}" alt="">` : "";
    const sidebarHtmlFinal = sidebarPhoto ? sidebarPhoto + "\n" + renderIds(page.sidebar) : renderIds(page.sidebar);
    if (meta.columns === 1) {
      return [mainHtml, sidebarHtmlFinal].filter(Boolean).join("\n");
    }
    if (page.fullWidth) {
      const prefix = isFirstPage && meta.headerPlacement !== "full-width" ? header : "";
      return [prefix, mainHtml, sidebarHtmlFinal].filter(Boolean).join("\n");
    }
    const sidebarFirst = sidebarSide === "left";
    const sidebarBlock = `<aside class="sidebar sb-bg-${ctx.design.sidebarBackground}">${isFirstPage && meta.headerPlacement === "sidebar-only" ? header : ""}${sidebarHtmlFinal}</aside>`;
    const mainBlock = `<div class="main">${isFirstPage && meta.headerPlacement === "main-only" ? header : ""}${mainHtml}</div>`;
    const sidebarTrack = `${sidebarWidth}fr`;
    const mainTrack = `${100 - sidebarWidth}fr`;
    const columnsHtml = sidebarFirst ? `${sidebarBlock}\n${mainBlock}` : `${mainBlock}\n${sidebarBlock}`;
    return `<div class="cols" style="grid-template-columns:${sidebarFirst ? sidebarTrack : mainTrack} ${sidebarFirst ? mainTrack : sidebarTrack}">${columnsHtml}</div>`;
  });
  const fullHeader = meta.headerPlacement === "full-width" || meta.columns === 1 ? header : "";
  let bodyHtml = [fullHeader, ...pageBlocks].filter(Boolean).join("\n");
  if (ctx.design.pageAccent === "left-border") {
    bodyHtml = `<div class="accent-left-border">${bodyHtml}</div>`;
  }
  return bodyHtml;
}

export function buildResumeFragment(
  data: ResumeData,
  options: RenderOptions = {},
): { style: string; body: string } {
  const ctx = createCtx(data, options);
  return { style: buildResumeStyle(data, ctx), body: buildResumeBodyHtml(data, ctx) };
}

export function buildResumeHtml(data: ResumeData, options: RenderOptions = {}): string {
  const locale = data.metadata.page.locale || "vi-VN";
  const { style, body } = buildResumeFragment(data, options);
  const name = data.basics.name.trim() || resumeFallbackName(locale);

  return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(name)}</title>
<style>
${style}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

export type { SectionType };
