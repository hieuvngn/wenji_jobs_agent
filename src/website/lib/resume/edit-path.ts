import type { ResumeData, SectionItem } from "./schema";
import { resolveSection } from "./schema";

/**
 * Inline-preview edit paths. `render-html.ts` stamps editable text with
 * `data-rpath="<path>"` when the editable render option is on; the builder's
 * preview reads that attribute back and writes the new text into the same
 * `ResumeData` through this module. Paths are dot-separated and use the ids
 * already present in the document (section id, item id, role id, custom
 * field id), so a rename of the underlying array order never breaks them:
 *
 *   basics.name
 *   basics.website.label
 *   basics.custom.<fieldId>.text
 *   section.<sectionId>.title
 *   section.<sectionId>.content            (summary only)
 *   item.<sectionId>.<itemId>.<field>
 *   item.<sectionId>.<itemId>.website.label
 *   item.<sectionId>.<itemId>.keywords
 *   role.<sectionId>.<itemId>.<roleId>.<field>
 */

export type EditKind = "text" | "multiline" | "keywords";

type Target = { read: () => string; write: (value: string) => void };

const BASIC_TEXT_FIELDS: Record<string, true> = {
  name: true,
  headline: true,
  email: true,
  phone: true,
  location: true,
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function stringField(record: Record<string, unknown> | null, field: string): Target | null {
  if (!record || typeof record[field] !== "string") return null;
  return {
    read: () => record[field] as string,
    write: (value) => {
      record[field] = value;
    },
  };
}

function websiteTarget(record: Record<string, unknown> | null, field: "label" | "url"): Target | null {
  const website = asRecord(record?.website);
  return stringField(website, field);
}

function keywordsTarget(record: Record<string, unknown> | null): Target | null {
  if (!record || !Array.isArray(record.keywords)) return null;
  const keywords = record.keywords as unknown[];
  return {
    read: () => keywords.filter((keyword): keyword is string => typeof keyword === "string").join(" · "),
    write: (value) => {
      const next: string[] = [];
      for (const part of value.split(/[·\n]/)) {
        const keyword = part.trim();
        if (keyword) next.push(keyword);
      }
      record.keywords = next;
    },
  };
}

function resolveTarget(data: ResumeData, path: string): Target | null {
  const parts = path.split(".");
  const [root] = parts;

  if (root === "basics") {
    if (parts.length === 2) {
      const field = parts[1]!;
      if (!BASIC_TEXT_FIELDS[field]) return null;
      return stringField(asRecord(data.basics), field);
    }
    if (parts[1] === "website" && parts.length === 3) {
      const field = parts[2];
      if (field !== "label" && field !== "url") return null;
      return websiteTarget(asRecord(data.basics), field);
    }
    if (parts[1] === "custom" && parts.length === 4) {
      const field = data.basics.customFields.find((entry) => entry.id === parts[2]);
      const name = parts[3];
      if (name !== "text" && name !== "link") return null;
      return stringField(asRecord(field), name);
    }
    return null;
  }

  if (root === "section" && parts.length === 3) {
    const resolved = resolveSection(data, parts[1]!);
    if (!resolved) return null;
    const section = asRecord(resolved.section);
    const field = parts[2];
    if (field === "title") return stringField(section, "title");
    if (field === "content" && resolved.kind === "summary") return stringField(section, "content");
    return null;
  }

  if (root === "item" && parts.length >= 4) {
    const resolved = resolveSection(data, parts[1]!);
    if (!resolved || resolved.kind === "summary") return null;
    const item = resolved.section.items.find((entry) => entry.id === parts[2]) as unknown as
      | (SectionItem & Record<string, unknown>)
      | undefined;
    if (!item) return null;
    const field = parts[3]!;
    if (field === "website" && parts.length === 5) {
      const name = parts[4];
      if (name !== "label" && name !== "url") return null;
      return websiteTarget(item, name);
    }
    if (field === "keywords") return keywordsTarget(item);
    if (parts.length !== 4) return null;
    return stringField(item, field);
  }

  if (root === "role" && parts.length === 5) {
    const resolved = resolveSection(data, parts[1]!);
    if (!resolved || resolved.kind === "summary") return null;
    const item = resolved.section.items.find((entry) => entry.id === parts[2]);
    const roles = asRecord(item)?.roles;
    if (!Array.isArray(roles)) return null;
    const role = roles.find((entry) => asRecord(entry)?.id === parts[3]);
    return stringField(asRecord(role), parts[4]!);
  }

  return null;
}

/** Normalize the text coming out of a contenteditable node for storage. */
export function normalizeEditValue(kind: EditKind, value: string): string {
  if (kind === "keywords") {
    return value
      .split(/[·\n]/)
      .map((part) => part.trim())
      .filter(Boolean)
      .join(" · ");
  }
  if (kind === "multiline") {
    return value
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/\s+$/g, ""))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return value.replace(/\s*\n\s*/g, " ").trim();
}

/** Current stored text for a path, normalized the same way the preview reads it. */
export function readEditValue(data: ResumeData, path: string, kind: EditKind): string | null {
  const target = resolveTarget(data, path);
  return target ? normalizeEditValue(kind, target.read()) : null;
}

/** Write preview text into the draft; returns false for unknown paths or no-op edits. */
export function applyEditValue(
  draft: ResumeData,
  path: string,
  kind: EditKind,
  value: string,
): boolean {
  const target = resolveTarget(draft, path);
  if (!target) return false;
  const current = normalizeEditValue(kind, target.read());
  const next = normalizeEditValue(kind, value);
  if (current === next) return false;
  target.write(next);
  return true;
}
