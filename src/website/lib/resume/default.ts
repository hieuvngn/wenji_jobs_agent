import type {
  CustomSection,
  CustomSectionType,
  ResumeData,
  SectionItem,
  SectionType,
} from "./schema";
import { resolveSection, sectionTypeOf } from "./schema";

/**
 * Defaults adapted from Reactive Resume (MIT) `defaultResumeData`: template
 * "onyx", primary rgba(220,38,38,1), sidebar width 35, margins 14/12, main
 * page [summary, experience, education, projects, volunteer, references,
 * profiles], sidebar [skills, certifications, awards, languages,
 * interests, publications]. Local defaults: Vietnamese locale + stacks that
 * exist on the export server (see FONT_OPTIONS in schema.ts).
 */

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

export type ResumePrefill = {
  name?: string | null;
  email?: string | null;
  headline?: string | null;
  location?: string | null;
  /** Confirmed skill labels from the candidate profile. */
  skills?: string[];
};

function sectionDefaults() {
  return {
    title: "",
    columns: 1,
    hidden: false,
    showHeading: true,
    keepTogether: false,
    startOnNewPage: false,
  };
}

const emptySection = () => ({ ...sectionDefaults(), items: [] as SectionItem[] });

export function defaultResumeData(prefill: ResumePrefill = {}): ResumeData {
  const basics = {
    name: prefill.name?.trim() ?? "",
    headline: prefill.headline?.trim() ?? "",
    email: prefill.email?.trim() ?? "",
    phone: "",
    location: prefill.location?.trim() ?? "",
    website: { url: "", label: "" },
    customFields: [] as { id: string; text: string; link: string }[],
    picture: { url: "" },
  };

  const skillItems: SectionItem<"skills">[] = (prefill.skills ?? [])
    .map((label) => label.trim())
    .filter(Boolean)
    .map((name) => ({ id: newId(), hidden: false, name, proficiency: "", level: 0, keywords: [] }));

  return {
    basics,
    summary: { ...sectionDefaults(), content: "" },
    sections: {
      profiles: emptySection() as ResumeData["sections"]["profiles"],
      experience: emptySection() as ResumeData["sections"]["experience"],
      education: emptySection() as ResumeData["sections"]["education"],
      projects: emptySection() as ResumeData["sections"]["projects"],
      skills: {
        ...(emptySection() as ResumeData["sections"]["skills"]),
        items: skillItems,
        keywordLayout: "inline",
        layout: "default",
      },
      languages: emptySection() as ResumeData["sections"]["languages"],
      interests: emptySection() as ResumeData["sections"]["interests"],
      awards: emptySection() as ResumeData["sections"]["awards"],
      certifications: emptySection() as ResumeData["sections"]["certifications"],
      publications: emptySection() as ResumeData["sections"]["publications"],
      volunteer: emptySection() as ResumeData["sections"]["volunteer"],
      references: emptySection() as ResumeData["sections"]["references"],
    },
    customSections: [],
    metadata: {
      template: "onyx",
      layout: {
        sidebarWidth: 35,
        sidebarSide: undefined,
        pages: [
          {
            fullWidth: false,
            main: ["summary", "experience", "education", "projects", "volunteer", "references", "profiles"],
            sidebar: ["skills", "certifications", "awards", "languages", "interests", "publications"],
          },
        ],
      },
      page: {
        gapX: 4,
        gapY: 6,
        marginX: 14,
        marginY: 12,
        format: "a4",
        locale: "vi-VN",
        hideLinkUnderline: false,
      },
      design: {
        colors: {
          primary: "rgba(24, 24, 27, 1)",
          text: "rgba(0, 0, 0, 1)",
          background: "rgba(255, 255, 255, 1)",
        },
        level: { type: "circle" },
      },
      typography: {
        body: { fontFamily: "liberation-sans", fontWeights: ["400"], fontSize: 10, lineHeight: 1.5 },
        heading: { fontFamily: "liberation-sans", fontWeights: ["700"], fontSize: 14, lineHeight: 1.5 },
        hyphenation: false,
      },
      notes: "",
    },
  };
}

const website = () => ({ url: "", label: "" });

/** A fresh empty entry for a section type (item forms bind to this shape). */
export function emptyItemFor<T extends SectionType>(type: T): SectionItem<T> {
  const base = { id: newId(), hidden: false };
  const byType: Record<SectionType, SectionItem> = {
    profiles: { ...base, network: "", username: "", website: website() },
    experience: { ...base, company: "", position: "", location: "", period: "", website: website(), description: "", roles: [] },
    education: { ...base, school: "", degree: "", area: "", grade: "", location: "", period: "", website: website(), description: "" },
    projects: { ...base, name: "", period: "", website: website(), description: "" },
    skills: { ...base, name: "", proficiency: "", level: 0, keywords: [] },
    languages: { ...base, language: "", fluency: "", level: 0 },
    interests: { ...base, name: "", keywords: [] },
    awards: { ...base, title: "", awarder: "", date: "", website: website(), description: "" },
    certifications: { ...base, title: "", issuer: "", date: "", website: website(), description: "" },
    publications: { ...base, title: "", publisher: "", date: "", website: website(), description: "" },
    volunteer: { ...base, organization: "", location: "", period: "", website: website(), description: "" },
    references: { ...base, name: "", position: "", website: website(), phone: "", description: "" },
  };
  return byType[type] as SectionItem<T>;
}

export function emptyCustomSection(type: CustomSectionType): CustomSection {
  const base = { ...sectionDefaults(), id: newId(), items: [] as SectionItem[] };
  if (type === "skills") {
    return { ...base, type, keywordLayout: "inline", layout: "default" } as CustomSection;
  }
  return { ...base, type } as unknown as CustomSection;
}

/** Primary text identifying an entry; empty means draft (upstream: not printed). */
export function entryPrimaryText(type: string, item: SectionItem): string {
  switch (type) {
    case "experience":
      return (item as SectionItem<"experience">).company.trim();
    case "education":
      return (item as SectionItem<"education">).school.trim();
    case "projects":
    case "skills":
    case "interests":
      return (item as SectionItem<"projects">).name.trim();
    case "languages":
      return (item as SectionItem<"languages">).language.trim();
    case "profiles":
      return (item as SectionItem<"profiles">).network.trim();
    case "awards":
    case "certifications":
    case "publications":
      return (item as SectionItem<"awards">).title.trim();
    case "volunteer":
      return (item as SectionItem<"volunteer">).organization.trim();
    case "references":
      return (item as SectionItem<"references">).name.trim();
    default:
      return "";
  }
}

export function entrySummaryText(type: string, item: SectionItem): string {
  const primary = entryPrimaryText(type, item);
  const secondary =
    type === "experience"
      ? (item as SectionItem<"experience">).position.trim()
      : type === "education"
        ? (item as SectionItem<"education">).degree.trim()
        : type === "awards"
          ? (item as SectionItem<"awards">).awarder.trim()
          : type === "certifications"
            ? (item as SectionItem<"certifications">).issuer.trim()
            : type === "publications"
              ? (item as SectionItem<"publications">).publisher.trim()
              : type === "volunteer"
                ? (item as SectionItem<"volunteer">).location.trim()
                : type === "languages"
                  ? (item as SectionItem<"languages">).fluency.trim()
                  : type === "profiles"
                    ? (item as SectionItem<"profiles">).username.trim()
                    : "";
  return [primary || "Mục chưa có tiêu đề", secondary].filter(Boolean).join(" — ");
}

/**
 * Remove a section id from every layout page/column. Custom sections are
 * deleted outright; built-in sections and summary keep their data and can be
 * re-added to the layout later.
 */
export function removeSectionFromLayout(draft: ResumeData, id: string): void {
  for (const page of draft.metadata.layout.pages) {
    page.main = page.main.filter((entry) => entry !== id);
    page.sidebar = page.sidebar.filter((entry) => entry !== id);
  }
  draft.customSections = draft.customSections.filter((section) => section.id !== id);
}

/**
 * Clone a section into a new custom section (fresh section/item ids, same
 * type and title) placed right after the source in the same page/column.
 * Summary and unresolvable ids return null without changing the draft.
 */
export function duplicateSectionAsCustom(draft: ResumeData, id: string): string | null {
  const resolved = resolveSection(draft, id);
  if (!resolved || resolved.kind === "summary") return null;
  const type = sectionTypeOf(resolved) as CustomSectionType;
  const source = resolved.section as { items: SectionItem[] } & Record<string, unknown>;
  const copy = structuredClone(source);
  copy.id = newId();
  copy.type = type;
  copy.items = copy.items.map((item) => {
    const itemCopy = structuredClone(item) as SectionItem & { roles?: { id: string }[] };
    itemCopy.id = newId();
    if (Array.isArray(itemCopy.roles)) {
      itemCopy.roles = itemCopy.roles.map((role) => ({ ...role, id: newId() }));
    }
    return itemCopy;
  });
  const custom = copy as unknown as CustomSection;
  draft.customSections.push(custom);
  for (const page of draft.metadata.layout.pages) {
    for (const group of ["main", "sidebar"] as const) {
      const index = page[group].indexOf(id);
      if (index >= 0) {
        page[group].splice(index + 1, 0, custom.id);
        return custom.id;
      }
    }
  }
  // Source is not placed: append the copy to the first page so it stays visible.
  const firstPage = draft.metadata.layout.pages[0] ?? { fullWidth: false, main: [] as string[], sidebar: [] as string[] };
  if (draft.metadata.layout.pages.length === 0) draft.metadata.layout.pages.push(firstPage);
  firstPage.main.push(custom.id);
  return custom.id;
}
