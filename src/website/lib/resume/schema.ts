import { z } from "zod";
import { templateSchema, type Template } from "./templates";

/**
 * Resume document payload, adapted from Reactive Resume (MIT, Copyright
 * (c) 2026 Amruth Pillai, upstream `packages/schema/src/resume/data.ts`).
 *
 * Deliberate local simplifications for the HTML/Playwright pipeline:
 * - No structured `dates` (upstream syncs them into `period`/`date` text on
 *   every save); period/date remain free text, e.g. "03/2022 – Hiện tại".
 * - Optional picture block (basics.picture.url may be empty or a data URL); section Phosphor icons, semantic stylesheet or
 *   styleRules: descriptions are plain text (blank line = new paragraph,
 *   leading "- " = bullet), rendered escaped by `render-html.ts`.
 * - Unknown keys are stripped (plain `z.object`) instead of upstream's
 *   `z.looseObject`, so stored documents only contain fields we render.
 * Kept verbatim in spirit: basics/summary, the 12 built-in section types,
 * custom sections as a discriminated union on `type`, section order living
 * in `metadata.layout.pages[].main/sidebar` (no index fields anywhere),
 * and the metadata page/design/typography settings.
 */

export type { Template } from "./templates";
export { templateSchema } from "./templates";

const text = () => z.string().catch("");
const bool = (fallback: boolean) => z.boolean().catch(fallback);

export const websiteSchema = z.object({ url: text(), label: text() });
export type Website = z.infer<typeof websiteSchema>;

const itemWebsiteSchema = websiteSchema.catch({ url: "", label: "" });

const baseItemSchema = z.object({ id: z.string(), hidden: bool(false) });

export const experienceItemSchema = baseItemSchema.extend({
  company: text(),
  position: text(),
  location: text(),
  period: text(),
  website: itemWebsiteSchema,
  description: text(),
  roles: z
    .array(z.object({ id: z.string(), position: text(), period: text(), description: text() }))
    .catch([]),
});
export type ExperienceItem = z.infer<typeof experienceItemSchema>;
export type RoleItem = ExperienceItem["roles"][number];

export const educationItemSchema = baseItemSchema.extend({
  school: text(),
  degree: text(),
  area: text(),
  grade: text(),
  location: text(),
  period: text(),
  website: itemWebsiteSchema,
  description: text(),
});
export type EducationItem = z.infer<typeof educationItemSchema>;

export const projectItemSchema = baseItemSchema.extend({
  name: text(),
  period: text(),
  website: itemWebsiteSchema,
  description: text(),
});
export type ProjectItem = z.infer<typeof projectItemSchema>;

export const skillItemSchema = baseItemSchema.extend({
  name: text(),
  proficiency: text(),
  level: z.number().min(0).max(5).catch(0),
  keywords: z.array(z.string()).catch([]),
});
export type SkillItem = z.infer<typeof skillItemSchema>;

export const languageItemSchema = baseItemSchema.extend({
  language: text(),
  fluency: text(),
  level: z.number().min(0).max(5).catch(0),
});
export type LanguageItem = z.infer<typeof languageItemSchema>;

export const profileItemSchema = baseItemSchema.extend({
  network: text(),
  username: text(),
  website: itemWebsiteSchema,
});
export type ProfileItem = z.infer<typeof profileItemSchema>;

export const interestItemSchema = baseItemSchema.extend({
  name: text(),
  keywords: z.array(z.string()).catch([]),
});
export type InterestItem = z.infer<typeof interestItemSchema>;

export const awardItemSchema = baseItemSchema.extend({
  title: text(),
  awarder: text(),
  date: text(),
  website: itemWebsiteSchema,
  description: text(),
});
export type AwardItem = z.infer<typeof awardItemSchema>;

export const certificationItemSchema = baseItemSchema.extend({
  title: text(),
  issuer: text(),
  date: text(),
  website: itemWebsiteSchema,
  description: text(),
});
export type CertificationItem = z.infer<typeof certificationItemSchema>;

export const publicationItemSchema = baseItemSchema.extend({
  title: text(),
  publisher: text(),
  date: text(),
  website: itemWebsiteSchema,
  description: text(),
});
export type PublicationItem = z.infer<typeof publicationItemSchema>;

export const volunteerItemSchema = baseItemSchema.extend({
  organization: text(),
  location: text(),
  period: text(),
  website: itemWebsiteSchema,
  description: text(),
});
export type VolunteerItem = z.infer<typeof volunteerItemSchema>;

export const referenceItemSchema = baseItemSchema.extend({
  name: text(),
  position: text(),
  website: itemWebsiteSchema,
  phone: text(),
  description: text(),
});
export type ReferenceItem = z.infer<typeof referenceItemSchema>;

const baseSectionSchema = z.object({
  title: text(),
  columns: z.number().int().min(1).max(6).catch(1),
  hidden: bool(false),
  showHeading: z.boolean().optional().catch(true),
  keepTogether: bool(false),
  startOnNewPage: bool(false),
});

const itemSection = <T extends z.ZodTypeAny>(itemSchema: T) =>
  baseSectionSchema.extend({ items: z.array(itemSchema) });

export const skillsSectionSchema = itemSection(skillItemSchema).extend({
  keywordLayout: z.enum(["inline", "list"]).catch("inline"),
  layout: z.enum(["default", "inline"]).catch("default"),
});

export const sectionsSchema = z.object({
  profiles: itemSection(profileItemSchema),
  experience: itemSection(experienceItemSchema),
  education: itemSection(educationItemSchema),
  projects: itemSection(projectItemSchema),
  skills: skillsSectionSchema,
  languages: itemSection(languageItemSchema),
  interests: itemSection(interestItemSchema),
  awards: itemSection(awardItemSchema),
  certifications: itemSection(certificationItemSchema),
  publications: itemSection(publicationItemSchema),
  volunteer: itemSection(volunteerItemSchema),
  references: itemSection(referenceItemSchema),
});

export type ResumeSections = z.infer<typeof sectionsSchema>;
export type SectionType = keyof ResumeSections;
export type SectionItem<T extends SectionType = SectionType> = ResumeSections[T]["items"][number];

export const BUILTIN_SECTION_TYPES = Object.keys(sectionsSchema.shape) as SectionType[];

/** Section types a custom (candidate-added) section may reuse for its items. */
export const CUSTOM_SECTION_TYPES = BUILTIN_SECTION_TYPES;
export type CustomSectionType = SectionType;

const customItemSchemaByType = {
  profiles: profileItemSchema,
  experience: experienceItemSchema,
  education: educationItemSchema,
  projects: projectItemSchema,
  skills: skillItemSchema,
  languages: languageItemSchema,
  interests: interestItemSchema,
  awards: awardItemSchema,
  certifications: certificationItemSchema,
  publications: publicationItemSchema,
  volunteer: volunteerItemSchema,
  references: referenceItemSchema,
} as const;

function customSectionVariant<T extends CustomSectionType>(type: T) {
  return baseSectionSchema.extend({
    id: z.string(),
    type: z.literal(type),
    items: z.array(customItemSchemaByType[type]),
  });
}

export const customSectionSchema = z.discriminatedUnion("type", [
  customSectionVariant("profiles"),
  customSectionVariant("experience"),
  customSectionVariant("education"),
  customSectionVariant("projects"),
  // Skills custom sections also carry the keyword/layout options.
  baseSectionSchema.extend({
    id: z.string(),
    type: z.literal("skills"),
    keywordLayout: z.enum(["inline", "list"]).catch("inline"),
    layout: z.enum(["default", "inline"]).catch("default"),
    items: z.array(skillItemSchema),
  }),
  customSectionVariant("languages"),
  customSectionVariant("interests"),
  customSectionVariant("awards"),
  customSectionVariant("certifications"),
  customSectionVariant("publications"),
  customSectionVariant("volunteer"),
  customSectionVariant("references"),
]);

export type CustomSection = z.infer<typeof customSectionSchema>;
export type AnySection =
  | { kind: "summary"; section: SummarySection }
  | { kind: "builtin"; type: SectionType; section: ResumeSections[SectionType] }
  | { kind: "custom"; section: CustomSection };

const summarySchema = baseSectionSchema.extend({ content: text() });
export type SummarySection = z.infer<typeof summarySchema>;

export const pictureSchema = z.object({ url: text() }).catch({ url: "" });
export type Picture = z.infer<typeof pictureSchema>;

export const basicsSchema = z.object({
  name: text(),
  headline: text(),
  email: text(),
  phone: text(),
  location: text(),
  website: websiteSchema.catch({ url: "", label: "" }),
  customFields: z.array(z.object({ id: z.string(), text: text(), link: text() })).catch([]),
  picture: pictureSchema.catch({ url: "" }),
});
export type Basics = z.infer<typeof basicsSchema>;

const pageLayoutSchema = z.object({
  fullWidth: bool(false),
  main: z.array(z.string()),
  sidebar: z.array(z.string()),
});
export type LayoutPage = z.infer<typeof pageLayoutSchema>;

export const layoutSchema = z.object({
  sidebarWidth: z.number().min(10).max(50).catch(35),
  sidebarSide: z.enum(["left", "right"]).optional().catch(undefined),
  pages: z.array(pageLayoutSchema).catch([]),
});
export type ResumeLayout = z.infer<typeof layoutSchema>;

export const pageSchema = z.object({
  gapX: z.number().min(0).catch(4),
  gapY: z.number().min(0).catch(6),
  marginX: z.number().min(0).max(100).catch(14),
  marginY: z.number().min(0).max(100).catch(12),
  format: z.enum(["a4", "letter"]).catch("a4"),
  locale: text().catch("vi-VN"),
  hideLinkUnderline: bool(false),
});
export type ResumePageSettings = z.infer<typeof pageSchema>;

const levelTypeSchema = z.enum(["hidden", "circle", "square", "rectangle", "rectangle-full", "progress-bar"]);

export const entryHeaderLayouts = ["stacked", "inline", "compact", "date-column", "eyebrow"] as const;
export const entryHeaderAccents = ["none", "rule", "bar", "band"] as const;

export const designSchema = z.object({
  colors: z.object({ primary: text(), text: text(), background: text() }).catch({
    primary: "rgba(220, 38, 38, 1)",
    text: "rgba(0, 0, 0, 1)",
    background: "rgba(255, 255, 255, 1)",
  }),
  level: z.object({ type: levelTypeSchema.catch("circle") }).catch({ type: "circle" as const }),
  entry: z
    .object({
      layout: z.enum(entryHeaderLayouts).catch("stacked"),
      lead: z.enum(["organization", "role"]).catch("organization"),
      accent: z.enum(entryHeaderAccents).catch("none"),
    })
    .optional()
    .catch(undefined),
});
export type ResumeDesign = z.infer<typeof designSchema>;

const fontWeightSchema = z.enum(["100", "200", "300", "400", "500", "600", "700", "800", "900"]);

export const typographyItemSchema = z.object({
  fontFamily: text(),
  fontWeights: z.array(fontWeightSchema).catch(["400"]),
  fontSize: z.number().min(6).max(24).catch(11),
  lineHeight: z.number().min(0.5).max(4).catch(1.5),
});
export type TypographyItem = z.infer<typeof typographyItemSchema>;

export const typographySchema = z.object({
  body: typographyItemSchema,
  heading: typographyItemSchema,
  hyphenation: bool(false),
});
export type Typography = z.infer<typeof typographySchema>;

export const metadataSchema = z.object({
  template: templateSchema.catch("onyx"),
  layout: layoutSchema,
  page: pageSchema,
  design: designSchema,
  typography: typographySchema,
  notes: text(),
});
export type ResumeMetadata = z.infer<typeof metadataSchema>;

export const resumeDataSchema = z.object({
  basics: basicsSchema,
  summary: summarySchema,
  sections: sectionsSchema,
  customSections: z.array(customSectionSchema).catch([]),
  metadata: metadataSchema,
});
export type ResumeData = z.infer<typeof resumeDataSchema>;

/** Canonical parse: fills `showHeading` defaults like upstream `parseResumeData`. */
export function parseResumeData(data: unknown): ResumeData {
  const parsed = resumeDataSchema.parse(data);
  parsed.summary.showHeading ??= true;
  for (const section of Object.values(parsed.sections)) section.showHeading ??= true;
  for (const section of parsed.customSections) section.showHeading ??= true;
  const entry = parsed.metadata.design.entry;
  if (entry?.layout === "stacked" && entry.lead === "organization" && entry.accent === "none") {
    delete parsed.metadata.design.entry;
  }
  return parsed;
}

export function isViLocale(locale: string | undefined): boolean {
  return (locale ?? "vi-VN").toLowerCase().startsWith("vi");
}

export type ResumeLanguage = "vi" | "en" | "zh" | "ja" | "ko";
export function resumeLanguage(locale: string | undefined): ResumeLanguage {
  const value = (locale ?? "vi-VN").toLowerCase();
  if (value.startsWith("vi")) return "vi";
  if (value.startsWith("zh")) return "zh";
  if (value.startsWith("ja")) return "ja";
  if (value.startsWith("ko")) return "ko";
  return "en";
}

/** Localized fallback used when the candidate has not entered a name yet. */
export function resumeFallbackName(locale: string | undefined): string {
  return (
    {
      vi: "Hồ sơ ứng viên",
      en: "Resume",
      zh: "个人简历",
      ja: "履歴書",
      ko: "이력서",
    } as const
  )[resumeLanguage(locale)];
}

const DEFAULT_TITLES: Record<ResumeLanguage, Record<string, string>> = {
  vi: {
    summary: "Tóm tắt",
    profiles: "Liên kết",
    experience: "Kinh nghiệm làm việc",
    education: "Học vấn",
    projects: "Dự án",
    skills: "Kỹ năng",
    languages: "Ngôn ngữ",
    interests: "Sở thích",
    awards: "Giải thưởng",
    certifications: "Chứng chỉ",
    publications: "Ấn phẩm",
    volunteer: "Hoạt động tình nguyện",
    references: "Người giới thiệu",
  },
  en: {
    summary: "Summary",
    profiles: "Profiles",
    experience: "Work Experience",
    education: "Education",
    projects: "Projects",
    skills: "Skills",
    languages: "Languages",
    interests: "Interests",
    awards: "Awards",
    certifications: "Certifications",
    publications: "Publications",
    volunteer: "Volunteer Experience",
    references: "References",
  },
  zh: {
    summary: "个人简介",
    profiles: "个人链接",
    experience: "工作经历",
    education: "教育背景",
    projects: "项目经历",
    skills: "技能",
    languages: "语言",
    interests: "兴趣爱好",
    awards: "奖项",
    certifications: "证书",
    publications: "出版物",
    volunteer: "志愿服务",
    references: "推荐人",
  },
  ja: {
    summary: "概要",
    profiles: "リンク",
    experience: "職務経歴",
    education: "学歴",
    projects: "プロジェクト",
    skills: "スキル",
    languages: "言語",
    interests: "趣味",
    awards: "受賞歴",
    certifications: "資格",
    publications: "出版物",
    volunteer: "ボランティア",
    references: "推薦者",
  },
  ko: {
    summary: "요약",
    profiles: "링크",
    experience: "경력",
    education: "학력",
    projects: "프로젝트",
    skills: "기술",
    languages: "언어",
    interests: "관심사",
    awards: "수상",
    certifications: "자격증",
    publications: "출판물",
    volunteer: "봉사활동",
    references: "추천인",
  },
};

/** Locale default heading used when a section title is left empty (upstream behavior). */
export function defaultSectionTitle(type: string, locale: string | undefined): string {
  return DEFAULT_TITLES[resumeLanguage(locale)][type] ?? type;
}

export function resolveSectionTitle(section: { title: string }, type: string, locale: string | undefined): string {
  return section.title.trim() || defaultSectionTitle(type, locale);
}

/** Resolve any section id used in layout arrays ("summary", a built-in key, or a custom UUID). */
export function resolveSection(data: ResumeData, id: string): AnySection | null {
  if (id === "summary") return { kind: "summary", section: data.summary };
  if (id in data.sections) {
    const type = id as SectionType;
    return { kind: "builtin", type, section: data.sections[type] };
  }
  const custom = data.customSections.find((section) => section.id === id);
  return custom ? { kind: "custom", section: custom } : null;
}

export function sectionTypeOf(resolved: AnySection): string {
  if (resolved.kind === "summary") return "summary";
  if (resolved.kind === "builtin") return resolved.type;
  return resolved.section.type;
}

// ---------------------------------------------------------------------------
// Fonts + design presets (stored `fontFamily` values are option ids below;
// the server Chromium and the browser preview share the same CSS stacks, so
// preview and exported PDF stay consistent).

export type FontOption = { id: string; label: string; stack: string };

export const FONT_OPTIONS: FontOption[] = [
  {
    id: "liberation-sans",
    label: "Sans hiện đại (Liberation Sans)",
    stack: '"Liberation Sans", "Helvetica Neue", Arial, "DejaVu Sans", sans-serif',
  },
  {
    id: "georgia-serif",
    label: "Serif cổ điển (Georgia)",
    stack: 'Georgia, "Times New Roman", "Liberation Serif", serif',
  },
  {
    id: "liberation-serif",
    label: "Serif gọn (Liberation Serif)",
    stack: '"Liberation Serif", Georgia, "Times New Roman", serif',
  },
  {
    id: "system-sans",
    label: "Sans hệ thống",
    stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  {
    id: "liberation-mono",
    label: "Đơn cách (Liberation Mono)",
    stack: '"Liberation Mono", Consolas, "DejaVu Sans Mono", monospace',
  },
];

export function fontStack(fontFamily: string): string {
  // Unknown stored values fall back to a safe generic stack; never emit the
  // raw stored string into CSS (it could break out of the declaration).
  return FONT_OPTIONS.find((option) => option.id === fontFamily)?.stack ?? FONT_OPTIONS[0]!.stack;
}

export type FontPairing = { id: string; label: string; body: string; heading: string };

export const FONT_PAIRINGS: FontPairing[] = [
  { id: "modern-sans", label: "Hiện đại", body: "liberation-sans", heading: "liberation-sans" },
  { id: "classic-serif", label: "Cổ điển", body: "georgia-serif", heading: "georgia-serif" },
  { id: "pro-sans-serif", label: "Chuyên nghiệp", body: "liberation-sans", heading: "georgia-serif" },
  { id: "editorial", label: "Biên tập", body: "liberation-serif", heading: "georgia-serif" },
  { id: "clean-system", label: "Gọn nhẹ", body: "system-sans", heading: "system-sans" },
];

export function matchFontPairing(metadata: ResumeMetadata): string | null {
  const { heading, body } = metadata.typography;
  return FONT_PAIRINGS.find((pairing) => pairing.heading === heading.fontFamily && pairing.body === body.fontFamily)?.id ?? null;
}

export type DensityPreset = { id: "compact" | "normal" | "roomy"; label: string; lineHeight: number; gapY: number };

export const DENSITIES: DensityPreset[] = [
  { id: "compact", label: "Gọn", lineHeight: 1.35, gapY: 4 },
  { id: "normal", label: "Vừa", lineHeight: 1.5, gapY: 6 },
  { id: "roomy", label: "Thưa", lineHeight: 1.65, gapY: 8 },
];

export function matchDensity(metadata: ResumeMetadata): DensityPreset["id"] | null {
  const lineHeight = metadata.typography.body.lineHeight;
  const gapY = metadata.page.gapY;
  return DENSITIES.find((preset) => preset.lineHeight === lineHeight && preset.gapY === gapY)?.id ?? null;
}

export type MarginPreset = { id: "narrow" | "normal" | "wide"; label: string; marginX: number; marginY: number };

export const MARGIN_PRESETS: MarginPreset[] = [
  { id: "narrow", label: "Hẹp", marginX: 10, marginY: 8 },
  { id: "normal", label: "Vừa", marginX: 14, marginY: 12 },
  { id: "wide", label: "Rộng", marginX: 19, marginY: 16 },
];

export function matchMargins(metadata: ResumeMetadata): MarginPreset["id"] | null {
  const { marginX, marginY } = metadata.page;
  return MARGIN_PRESETS.find((preset) => preset.marginX === marginX && preset.marginY === marginY)?.id ?? null;
}

/** Body text-size slider bounds (pt); heading scales proportionally (upstream TEXT_SIZE). */
export const TEXT_SIZE = { min: 9, max: 12.5, step: 0.5 } as const;

export const ACCENTS: { label: string; hex: string }[] = [
  { label: "Đỏ", hex: "#dc2626" },
  { label: "Lục bảo", hex: "#0b6b45" },
  { label: "Xanh dương", hex: "#2563eb" },
  { label: "Tím", hex: "#7c3aed" },
  { label: "Hổ phách", hex: "#d97706" },
  { label: "Hồng", hex: "#e11d48" },
  { label: "Xám than", hex: "#334155" },
  { label: "Đen", hex: "#111827" },
];

/** Stored colors are rgba() strings (upstream); color inputs need #rrggbb. */
export function hexToRgba(hex: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;
  const value = Number.parseInt(match[1]!, 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, 1)`;
}

export function rgbaToHex(color: string): string {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
  if (!match) return "#000000";
  const toHex = (part: string) => Number(part).toString(16).padStart(2, "0");
  return `#${toHex(match[1]!)}${toHex(match[2]!)}${toHex(match[3]!)}`;
}
