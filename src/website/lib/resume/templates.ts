import { z } from "zod";
import type { ResumeData } from "./schema";

/**
 * Template catalog adapted from Reactive Resume (MIT, Copyright (c) 2026
 * Amruth Pillai): `templateLayouts` mirrors upstream
 * `packages/schema/src/templates.ts` — the single source for columns/side/ATS.
 * `align` is a local extension used by our HTML renderer to vary header
 * alignment per template without porting the upstream Forme renderers.
 */
export const templateSchema = z.enum([
  "azurill",
  "bronzor",
  "chikorita",
  "ditgar",
  "ditto",
  "gengar",
  "glalie",
  "kakuna",
  "lapras",
  "leafish",
  "meowth",
  "onyx",
  "persian",
  "pikachu",
  "porygon",
  "rhyhorn",
  "scizor",
  "smeargle",
]);

export type Template = z.infer<typeof templateSchema>;

export type HeaderAlign = "left" | "center";

export type PhotoPlacement = "above" | "left" | "right" | "sidebar-top";
export type PhotoShape = "circle" | "rounded" | "square";
export type PhotoConfig = { placement: PhotoPlacement; align?: "center" | "start"; shape: PhotoShape; portrait: boolean };

/** How a template lays out the page. */
export type TemplateLayout = {
  /** Two-column templates print the sidebar as a column of its own; one-column templates read top to bottom. */
  columns: 1 | 2;
  /** Where the sidebar column sits by default. Null for one-column templates. */
  sidebarSide: "left" | "right" | null;
  /** Where the header sits: across the page, over the main column only, or in the sidebar. */
  headerPlacement: "full-width" | "main-only" | "sidebar-only";
  /** One reading order and plain text headings, which applicant tracking systems read cleanly. */
  atsSafe: boolean;
  /** Header text alignment used by the HTML renderer. */
  align: HeaderAlign;
};

const oneColumn = (align: HeaderAlign): TemplateLayout => ({
  columns: 1,
  sidebarSide: null,
  headerPlacement: "full-width",
  atsSafe: true,
  align,
});

export const templateLayouts: Record<Template, TemplateLayout> = {
  azurill: { columns: 2, sidebarSide: "left", headerPlacement: "full-width", atsSafe: false, align: "center" },
  // Bronzor prints sidebar sections as labelled rows inside one column.
  bronzor: oneColumn("left"),
  chikorita: { columns: 2, sidebarSide: "right", headerPlacement: "main-only", atsSafe: false, align: "left" },
  ditgar: { columns: 2, sidebarSide: "left", headerPlacement: "sidebar-only", atsSafe: false, align: "center" },
  ditto: { columns: 2, sidebarSide: "left", headerPlacement: "full-width", atsSafe: false, align: "center" },
  gengar: { columns: 2, sidebarSide: "left", headerPlacement: "sidebar-only", atsSafe: false, align: "center" },
  glalie: { columns: 2, sidebarSide: "left", headerPlacement: "sidebar-only", atsSafe: false, align: "center" },
  kakuna: oneColumn("left"),
  lapras: oneColumn("center"),
  leafish: { columns: 2, sidebarSide: "right", headerPlacement: "full-width", atsSafe: false, align: "center" },
  meowth: oneColumn("left"),
  onyx: oneColumn("left"),
  persian: oneColumn("center"),
  pikachu: { columns: 2, sidebarSide: "left", headerPlacement: "main-only", atsSafe: false, align: "center" },
  porygon: oneColumn("left"),
  rhyhorn: oneColumn("left"),
  scizor: oneColumn("center"),
  smeargle: oneColumn("left"),
};

/**
 * Visual traits of a template's Page renderer, distilled for our HTML
 * renderer: header/sidebar backgrounds, contact + section-title treatment,
 * default entry/skill layouts, page accent and spacing rhythm. Extracted
 * from upstream `packages/pdf/src/templates/<id>/<Tên>Page.tsx` plus the
 * shared template-base/sidebar-background/metrics/entry-header/sections/
 * level-display/types helpers; `fixed` sidebar colour is used only when
 * upstream hard-codes a colour instead of the user's `colors.primary`.
 */
export type TemplateDesign = {
  headerBackground: "none" | "primary" | "tint";
  contactsLayout: "inline" | "stacked";
  sidebarBackground: "none" | "tint" | "primary" | "fixed";
  /** Only when sidebarBackground === "fixed". */
  sidebarFixedColor?: string;
  sectionTitleStyle: "rule" | "band" | "bar" | "plain";
  /** Heading placement: normal stacked title, centred title (Kakuna), or a label column beside the items (Bronzor). */
  sectionHeadingLayout: "stacked" | "centered" | "side-label";
  /** Where skill level marks sit relative to proficiency/keywords (Gengar: right after the name). */
  skillsPresentation: "after-details" | "after-name";
  /** Entry-header accent used only when `metadata.design.entry` is unset (Ditgar main entries: left bar). */
  entryAccentDefault: "none" | "bar";
  entryLayoutDefault: "stacked" | "inline" | "compact" | "date-column" | "eyebrow";
  skillsLayoutDefault: "inline" | "list";
  pageAccent: "none" | "left-border";
  /** Multiplier (> 0) on the template's gap rhythm. */
  rhythm: number;
};

export type TemplateMeta = TemplateLayout & {
  id: Template;
  /** Display name shown in the gallery (upstream gallery names). */
  label: string;
  /** Vietnamese gallery description, translated from upstream `data.ts`. */
  description: string;
  /** Vietnamese style tags, translated from upstream `data.ts`. */
  tags: string[];
  design: TemplateDesign;
  photo: PhotoConfig;
};

const LABELS: Record<Template, string> = {
  azurill: "Azurill",
  bronzor: "Bronzor",
  chikorita: "Chikorita",
  ditgar: "Ditgar",
  ditto: "Ditto",
  gengar: "Gengar",
  glalie: "Glalie",
  kakuna: "Kakuna",
  lapras: "Lapras",
  leafish: "Leafish",
  meowth: "Meowth",
  onyx: "Onyx",
  persian: "Persian",
  pikachu: "Pikachu",
  porygon: "Porygon",
  rhyhorn: "Rhyhorn",
  scizor: "Scizor",
  smeargle: "Smeargle",
};

/** Gallery text translated from upstream `apps/web/src/dialogs/resume/template/data.ts` (names kept as labels). */
const GALLERY: Record<Template, { description: string; tags: string[] }> = {
  azurill: {
    description:
      "Hai cột với thanh bên màu đậm và thanh kỹ năng; rất hợp cho các vai trò sáng tạo hoặc công nghệ nơi khuyến khích sự nổi bật về thị giác.",
    tags: ["Sáng tạo", "Công nghệ", "Nổi bật thị giác"],
  },
  bronzor: {
    description:
      "Một cột với các hàng mục có nhãn và đường phân cách tinh tế. Bố cục gọn cho kinh nghiệm, học vấn và các chi tiết phụ trợ.",
    tags: ["Sạch sẽ", "Chuyên nghiệp", "Doanh nghiệp", "Tài chính", "Tư vấn"],
  },
  chikorita: {
    description:
      "Hai cột với điểm nhấn header mềm mại và ảnh đại diện tròn; lý tưởng cho marketing, nhân sự hoặc các vai trò tiếp xúc khách hàng.",
    tags: ["Điểm nhấn mềm mại", "Marketing", "Nhân sự", "Tiếp xúc khách hàng"],
  },
  ditgar: {
    description:
      "Hai cột với thanh bên xanh teal đậm và lưới kỹ năng; cảm giác hiện đại cho lập trình viên, khoa học dữ liệu hoặc PM kỹ thuật.",
    tags: ["Hiện đại", "Lập trình viên", "Khoa học dữ liệu", "PM kỹ thuật", "Thanh bên tối"],
  },
  ditto: {
    description:
      "Hai cột bên dưới dải header màu. Đặt kinh nghiệm ở cột chính và chi tiết phụ trợ ở thanh bên.",
    tags: ["Tối giản", "Nhiều văn bản", "Truyền thống"],
  },
  gengar: {
    description:
      "Hai cột với màu nhấn và typography sạch; lựa chọn cân bằng cho phân tích nghiệp vụ hoặc vận hành.",
    tags: ["Màu nhấn", "Typography sạch", "Phân tích nghiệp vụ", "Vận hành"],
  },
  glalie: {
    description:
      "Hai cột, tối giản với thanh bên xám nhạt và biểu tượng tinh tế; chuyên nghiệp và tiết chế cho luật, tài chính hoặc vị trí điều hành.",
    tags: ["Tối giản", "Chuyên nghiệp", "Pháp lý", "Tài chính", "Điều hành", "Tiết chế"],
  },
  kakuna: {
    description:
      "Một cột với viền trái magenta làm điểm nhấn; gọn và hiệu quả cho ứng viên mới đi làm hoặc thực tập.",
    tags: ["Thân thiện ATS", "Gọn", "Hiệu quả", "Mới đi làm", "Thực tập", "Điểm nhấn magenta"],
  },
  lapras: {
    description: "Một cột; chỉn chu và nghiêm túc cho các vị trí senior hoặc cấp doanh nghiệp.",
    tags: ["Thân thiện ATS", "Chỉn chu", "Senior", "Doanh nghiệp"],
  },
  leafish: {
    description:
      "Hai cột với thanh bên màu trầm; mộc mạc và điềm tĩnh, hợp với bền vững, y tế hoặc phi lợi nhuận.",
    tags: ["Thanh bên trầm", "Mộc mạc", "Điềm tĩnh", "Bền vững", "Y tế", "Phi lợi nhuận"],
  },
  meowth: {
    description:
      "Một cột với tiêu đề mục viết hoa trên đường kẻ và ảnh cạnh tên; gọn và thân thiện ATS, rất hợp với quy ước CV châu Á (CN/JP/KR).",
    tags: ["Thân thiện ATS", "Tiêu đề có kẻ ngang", "Gọn", "Phong cách châu Á", "CN/JP/KR"],
  },
  onyx: {
    description:
      "Một cột với ảnh cạnh header và tiêu đề mục rõ ràng. Bố cục đơn giản từ trên xuống cho kinh nghiệm của bạn.",
    tags: ["Thân thiện ATS", "Đa năng", "Chuyên nghiệp", "Kỹ thuật"],
  },
  persian: {
    description: "Một cột phong cách Wall Street với header căn giữa và tiêu đề mục có kẻ ngang.",
    tags: ["Thân thiện ATS", "Tài chính", "Tư vấn", "Truyền thống"],
  },
  pikachu: {
    description:
      "Hai cột với màu ở lề trái; đơn giản và gần gũi cho vai trò sáng tạo, biên tập hoặc junior.",
    tags: ["Đơn giản", "Sáng tạo", "Biên tập", "Junior", "Màu nhấn"],
  },
  porygon: {
    description:
      "Biểu mẫu kẻ dòng một cột lấy cảm hứng từ rirekisho Nhật Bản: header đóng khung gồm các ô trường và mỗi mục là một bảng với thanh tiêu đề đặc; dày đặc và dễ quét cho kỹ thuật, vận hành hoặc ứng tuyển tại Nhật.",
    tags: ["Thân thiện ATS", "Lưới kẻ dòng", "Dày đặc", "Có cấu trúc", "Kỹ thuật", "Vận hành", "Phong cách châu Á"],
  },
  rhyhorn: {
    description:
      "Một cột với header trên tối giản và nhiều khoảng trắng; sạch và hiện đại cho designer hoặc người sáng tạo nội dung.",
    tags: ["Thân thiện ATS", "Tối giản", "Sạch sẽ", "Hiện đại", "Designer", "Sáng tạo nội dung", "Khoảng trắng"],
  },
  scizor: {
    description:
      "Một cột với tiêu đề mục viết hoa và đường kẻ trên cùng màu chính ở mọi trang; chỉn chu cho CV điều hành, tư vấn hoặc startup.",
    tags: ["Thân thiện ATS", "Tiêu đề viết hoa", "Điều hành", "Tư vấn", "Startup"],
  },
  smeargle: {
    description:
      "Một cột trình bày như bài tạp chí: tên hiển thị lớn dưới dòng kicker viết hoa và tóm tắt nổi bật hơn như standfirst; tinh tế cho writer, designer và truyền thông.",
    tags: ["Thân thiện ATS", "Biên tập", "Tạp chí", "Serif", "Writer", "Designer", "Truyền thông"],
  },
};

/**
 * Per-template design descriptors. Traits come from each upstream Page file
 * (header band/column backgrounds, contact list direction, section-heading
 * layout/borders, entry-header accents, skill level placement, gap factors);
 * entry/skill defaults match upstream's shared factory defaults
 * (`entryHeaderOf` stacked, skills keywordLayout inline) unless the Page
 * itself overrides them. Where an upstream gallery description in `data.ts`
 * disagrees with the current Page code (Azurill/Ditgar sidebars, Kakuna's
 * page border), the Page code wins: azurill/ditgar sidebar fills and
 * kakuna's page accent follow the code, and the pairs that differ only in
 * structure are told apart by `sectionHeadingLayout` (Bronzor side-label
 * rows, Kakuna centred headings), `entryAccentDefault` (Ditgar's bar on
 * main entry headers) and `skillsPresentation` (Gengar's level-after-name).
 */
const DESIGNS: Record<Template, TemplateDesign> = {
  // Plain primary headings, no sidebar fill; upstream section timeline has no descriptor slot.
  azurill: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "plain", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Side-label rows: heading column (sidebarWidth%) beside items, top rule over the row.
  bronzor: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "side-label", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Full-height primary right sidebar (SidebarBackground + sidebarColumn).
  chikorita: { headerBackground: "none", contactsLayout: "stacked", sidebarBackground: "primary", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // PrimaryTint(0.2) sidebar + primary header block atop it, contacts stacked; main entry headers carry a left bar.
  ditgar: { headerBackground: "primary", contactsLayout: "stacked", sidebarBackground: "tint", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "bar", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Coloured header band across the top; plain primary headings, no sidebar fill.
  ditto: { headerBackground: "primary", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "plain", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Tint sidebar with a primary header block (getPrimaryTint 0.2 + header primary), contacts stacked; skill level right after the name.
  gengar: { headerBackground: "primary", contactsLayout: "stacked", sidebarBackground: "tint", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-name", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Light tint sidebar band (getPrimaryTint 0.36) running the full page height; boxed stacked contacts.
  glalie: { headerBackground: "none", contactsLayout: "stacked", sidebarBackground: "tint", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Centred ruled headings (textAlign center in Page code); compact rhythm, no page border in code.
  kakuna: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "centered", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 0.9 },
  // Card sections (gapY 1.5 group rhythm); heading sits plain on the card border.
  lapras: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "plain", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1.5 },
  // Tint header bands (primary alpha 0.1 intro + 0.2 contact band); sidebar itself unfilled.
  leafish: { headerBackground: "tint", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Uppercase ruled headings, left-aligned stack; compact rhythm per gallery description.
  meowth: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 0.9 },
  // Plain headings under a primary-ruled photo header.
  onyx: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "plain", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Wall Street centred header, uppercase ruled headings, airy gapY 1.5 page rhythm.
  persian: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1.5 },
  // Primary header card over the main column; sidebar unfilled.
  pikachu: { headerBackground: "primary", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Solid title bars (band headings) and bordered table cells; dense rhythm.
  porygon: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "band", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 0.85 },
  // Stacked ruled headings under a minimal left-aligned header; level after skill details.
  rhyhorn: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "rule", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Uppercase plain headings; the primary top page rule has no descriptor slot (pageAccent is left-only).
  scizor: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "plain", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1 },
  // Editorial plain headings; airy section rhythm (gapY 0.5).
  smeargle: { headerBackground: "none", contactsLayout: "inline", sidebarBackground: "none", sectionTitleStyle: "plain", sectionHeadingLayout: "stacked", skillsPresentation: "after-details", entryAccentDefault: "none", entryLayoutDefault: "stacked", skillsLayoutDefault: "inline", pageAccent: "none", rhythm: 1.25 },
};

const PHOTOS: Record<Template, PhotoConfig> = {
  azurill: { placement: "above", align: "center", shape: "circle", portrait: false },
  bronzor: { placement: "above", align: "center", shape: "rounded", portrait: false },
  chikorita: { placement: "left", shape: "rounded", portrait: true },
  ditgar: { placement: "above", align: "start", shape: "circle", portrait: false },
  ditto: { placement: "left", shape: "rounded", portrait: false },
  gengar: { placement: "above", align: "start", shape: "rounded", portrait: false },
  glalie: { placement: "above", align: "center", shape: "circle", portrait: false },
  kakuna: { placement: "above", align: "center", shape: "square", portrait: false },
  lapras: { placement: "left", shape: "rounded", portrait: false },
  leafish: { placement: "left", shape: "circle", portrait: false },
  meowth: { placement: "right", shape: "rounded", portrait: true },
  onyx: { placement: "left", shape: "rounded", portrait: false },
  persian: { placement: "right", shape: "circle", portrait: false },
  pikachu: { placement: "sidebar-top", shape: "rounded", portrait: true },
  porygon: { placement: "right", shape: "rounded", portrait: false },
  rhyhorn: { placement: "right", shape: "circle", portrait: false },
  scizor: { placement: "right", shape: "rounded", portrait: true },
  smeargle: { placement: "right", shape: "rounded", portrait: true },
};

export const TEMPLATES: TemplateMeta[] = (Object.keys(templateLayouts) as Template[]).map((id) => ({
  id,
  label: LABELS[id],
  description: GALLERY[id].description,
  tags: GALLERY[id].tags,
  design: DESIGNS[id],
  photo: PHOTOS[id],
  ...templateLayouts[id],
}));

export function templateMeta(template: string): TemplateMeta {
  return TEMPLATES.find((entry) => entry.id === template) ?? TEMPLATES.find((entry) => entry.id === "onyx")!;
}

/**
 * Display names for the four presets surfaced in the Stitch resume list and
 * design panel. Other registry templates keep their gallery label.
 */
export const STITCH_TEMPLATE_NAMES: Partial<Record<Template, string>> = {
  onyx: "Minimal Clean",
  azurill: "Modern Two-Col",
  bronzor: "ATS Classic",
  porygon: "Tech Mono",
};

/**
 * Content fingerprint for thumbnail caching, mirroring upstream
 * `thumbnails.ts`: FNV-1a (32-bit, hex) over the resume JSON with the
 * template nulled out, so the value never depends on the template. The
 * `template` parameter is kept for the UI cache key signature.
 */
export function templateFingerprint(data: ResumeData, template: Template): string {
  void template;
  const payload = JSON.stringify({ ...data, metadata: { ...data.metadata, template: null } });
  let hash = 0x811c9dc5;
  for (let index = 0; index < payload.length; index++) {
    hash = Math.imul(hash ^ payload.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Whether a value holds a non-empty string outside the opaque id/hidden keys (empty website labels do not count). */
function hasDisplayText(value: unknown): boolean {
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.some(hasDisplayText);
  if (value !== null && typeof value === "object") {
    return Object.entries(value).some(
      ([key, entryValue]) => key !== "id" && key !== "hidden" && hasDisplayText(entryValue),
    );
  }
  return false;
}

/**
 * Whether the resume carries real content beyond prefilled basics: a
 * non-empty summary, or any visible item in a built-in/custom section with
 * displayable text. Only sections actually placed in `layout.pages` count
 * (the ids the renderer will print); unplaced sections, hidden sections
 * (including a hidden summary) and hidden items do not count.
 */
export function resumeHasContent(data: ResumeData): boolean {
  const placedIds = new Set(
    data.metadata.layout.pages.flatMap((page) => [...page.main, ...page.sidebar]),
  );
  if (
    placedIds.has("summary") &&
    !data.summary.hidden &&
    data.summary.content.trim() !== ""
  )
    return true;
  const placedSections: { hidden: boolean; items: { hidden: boolean }[] }[] = [
    ...(Object.entries(data.sections)
      .filter(([type]) => placedIds.has(type))
      .map(([, section]) => section) as { hidden: boolean; items: { hidden: boolean }[] }[]),
    ...(data.customSections.filter((section) => placedIds.has(section.id)) as {
      hidden: boolean;
      items: { hidden: boolean }[];
    }[]),
  ];
  return placedSections.some(
    (section) =>
      !section.hidden &&
      section.items.some((item) => !item.hidden && hasDisplayText(item)),
  );
}
