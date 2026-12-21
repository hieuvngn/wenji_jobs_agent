import { foldText } from "@/lib/text-fold";
import { SKILL_LEXICON, type SkillLexiconEntry } from "@/server/skills/lexicon";
import type { ClassifiedRequirement, RequirementKind } from "./skill-matching";

export type ExtractedRequirements = {
  requirements: ClassifiedRequirement[];
  unclassified: string[];
};

type AliasIndex = { entry: SkillLexiconEntry; alias: string };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildAliasIndex(): AliasIndex[] {
  return SKILL_LEXICON.flatMap((entry) =>
    [entry.label, ...entry.aliases].map((alias) => ({
      entry,
      alias: foldText(alias).trim(),
    })),
  )
    .filter((item) => item.alias.length > 0)
    .sort((left, right) => right.alias.length - left.alias.length);
}

const ALIAS_INDEX = buildAliasIndex();
// First entry in the length-sorted index wins for duplicate folded aliases.
const ALIAS_LOOKUP = new Map<string, AliasIndex>();
for (const item of ALIAS_INDEX) {
  if (!ALIAS_LOOKUP.has(item.alias)) ALIAS_LOOKUP.set(item.alias, item);
}
const ALIAS_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${ALIAS_INDEX.map((item) => escapeRegExp(item.alias)).join("|")})(?![\\p{L}\\p{N}_])`,
  "giu",
);

const REQUIRED_HEADINGS = [
  "yeu cau bat buoc",
  "bat buoc",
  "yeu cau",
  "required",
  "requirements",
  "must have",
  "must-have",
  "minimum qualifications",
  "qualifications",
  "what you need",
  "your skills and experience",
];

const PREFERRED_HEADINGS = [
  "uu tien",
  "nice to have",
  "nice-to-have",
  "preferred",
  "plus",
  "bonus",
  "diem cong",
  "la loi the",
];

function classifyHeading(lineFolded: string): RequirementKind | null {
  const folded = lineFolded
    .replace(/[^a-z0-9\s-]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (!folded) return null;

  if (PREFERRED_HEADINGS.some((heading) => folded === heading || folded.startsWith(`${heading} `) || folded.includes(heading))) {
    // Avoid classifying "requirements" lines as preferred when they contain "preferred"
    const hasPreferred = PREFERRED_HEADINGS.some((heading) => folded.includes(heading));
    if (hasPreferred) return "preferred";
  }
  if (REQUIRED_HEADINGS.some((heading) => folded === heading || folded.startsWith(`${heading} `) || folded.includes(heading))) {
    // "requirements preferred"? unlikely; prefer explicit preferred.
    const hasPreferred = PREFERRED_HEADINGS.some((heading) => folded.includes(heading));
    if (hasPreferred) return "preferred";
    return "required";
  }
  return null;
}

function detectKindFromText(folded: string): RequirementKind | null {
  if (/\b(nice to have|preferred|plus|bonus|uu tien|la loi the|diem cong)\b/.test(folded)) return "preferred";
  if (/\b(required|must have|bat buoc|yeu cau)\b/.test(folded)) return "required";
  return null;
}

function cleanEvidence(line: string): string {
  return line.replace(/^[\s\-*•\d.)]+/, "").trim().slice(0, 240);
}

function isLikelyUnclassifiedToken(line: string): string | null {
  const cleaned = cleanEvidence(line);
  if (!cleaned) return null;
  // Ignore long sentences; we only want short skill-like tokens/phrases.
  if (cleaned.length > 80) return null;
  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  if (wordCount > 8) return null;
  // Avoid generic noise lines.
  const folded = foldText(cleaned);
  if (/^(\d+\+?\s*(nam|years?)\s*(kinh nghiem|experience)?|hoc van|bang cap|gioi tinh|tuoi|luong)\b/.test(folded)) return null;
  // Looks like it could be a skill/technology name (contains letters/numbers).
  if (!/[\p{L}\p{N}]/u.test(cleaned)) return null;
  return cleaned;
}

function hasKnownSkillInFolded(folded: string): boolean {
  ALIAS_PATTERN.lastIndex = 0;
  return ALIAS_PATTERN.test(folded);
}

function lineHasKnownSkill(line: string): boolean {
  return hasKnownSkillInFolded(foldText(line));
}

export function extractJobRequirements(jdText: string): ExtractedRequirements {
  const lines = jdText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let currentKind: RequirementKind = "required";
  let sawSection = false;
  const byCode = new Map<string, ClassifiedRequirement>();
  const unclassified: string[] = [];

  function splitMixedLine(line: string): Array<{ text: string; kind: RequirementKind }> {
    // Split lines like "Bắt buộc: A, B. Ưu tiên: C" into segments.
    const markers: Array<{ index: number; kind: RequirementKind; length: number }> = [];
    const patterns: Array<{ re: RegExp; kind: RequirementKind }> = [
      { re: /(?:nice to have|uu tien|preferred|plus|bonus|diem cong|la loi the)\s*[:：]?/giu, kind: "preferred" },
      { re: /(?:yeu cau bat buoc|bat buoc|required|must have|yeu cau|requirements|qualifications)\s*[:：]?/giu, kind: "required" },
    ];
    for (const { re, kind } of patterns) {
      for (const m of line.matchAll(re)) {
        markers.push({ index: m.index ?? 0, kind, length: m[0].length });
      }
    }
    markers.sort((a, b) => a.index - b.index);
    if (markers.length === 0) return [{ text: line, kind: currentKind }];
    const hasPreferred = markers.some((m) => m.kind === "preferred");
    const hasRequired = markers.some((m) => m.kind === "required");
    if (!(hasPreferred && hasRequired)) {
      // single kind marker; let caller handle
      const first = markers[0];
      return [{ text: line, kind: first?.kind ?? currentKind }];
    }
    const segments: Array<{ text: string; kind: RequirementKind }> = [];
    for (let i = 0; i < markers.length; i++) {
      const marker = markers[i];
      if (!marker) continue;
      const start = marker.index;
      const end = markers[i + 1]?.index ?? line.length;
      const text = line.slice(start, end).trim();
      if (text) segments.push({ text, kind: marker.kind });
    }
    return segments.length > 0 ? segments : [{ text: line, kind: currentKind }];
  }

  for (const line of lines) {
    const foldedLine = foldText(line);
    const headingKind = classifyHeading(foldedLine);
    const knownInLine = hasKnownSkillInFolded(foldedLine);
    if (headingKind && !knownInLine) {
      // Only treat as heading when it's not also a content line.
      const cleaned = cleanEvidence(line);
      const folded = foldText(cleaned).replace(/[^a-z0-9\s-]+/g, " ").trim().replace(/\s+/g, " ");
      const isJustHeading = REQUIRED_HEADINGS.concat(PREFERRED_HEADINGS).some((h) => folded === h || folded === `${h}s`);
      if (isJustHeading || cleaned.length <= 40) {
        currentKind = headingKind;
        sawSection = true;
        continue;
      }
    }

    const inlineKind = detectKindFromText(foldedLine);
    // Mixed line containing both required and preferred markers.
    const hasPreferredMarker = /(?:nice to have|uu tien|preferred|plus|bonus|diem cong|la loi the)/.test(foldedLine);
    const hasRequiredMarker = /(?:yeu cau bat buoc|bat buoc|required|must have|yeu cau|requirements|qualifications)/.test(foldedLine);
    const segments = (hasPreferredMarker && hasRequiredMarker) ? splitMixedLine(line) : [{ text: line, kind: (headingKind && knownInLine) ? headingKind : (inlineKind ?? currentKind) }];

    for (const segment of segments) {
      const kind = segment.kind;
      const segText = segment.text;
      const folded = segText === line ? foldedLine : foldText(segText);
      const found: Array<{ entry: SkillLexiconEntry; index: number; matched: string }> = [];
      ALIAS_PATTERN.lastIndex = 0;
      for (const match of folded.matchAll(ALIAS_PATTERN)) {
        const alias = ALIAS_LOOKUP.get(match[0].toLowerCase());
        if (!alias) continue;
        found.push({ entry: alias.entry, index: match.index ?? 0, matched: match[0] });
      }

      if (found.length === 0) {
        // Unclassified: only in requirement-ish contexts (sections seen, bullet-like line, or explicit req keyword).
        const isBullet = /^[\-*\u2022\d.)]/.test(segText);
        const inReqContext = sawSection || isBullet || inlineKind !== null || headingKind !== null;
        if (inReqContext) {
          const token = isLikelyUnclassifiedToken(segText);
          if (token && !lineHasKnownSkill(token)) unclassified.push(token);
        }
        continue;
      }

      // Dedup by code within line; keep first evidence.
      const seenInLine = new Set<string>();
      for (const item of found) {
        if (seenInLine.has(item.entry.code)) continue;
        seenInLine.add(item.entry.code);
        const existing = byCode.get(item.entry.code);
        if (!existing) {
          byCode.set(item.entry.code, {
            code: item.entry.code,
            label: item.entry.label,
            kind,
            jdEvidence: cleanEvidence(segText) || item.entry.label,
          });
        } else if (existing.kind === "preferred" && kind === "required") {
          // If mentioned as required anywhere, treat as required (conservative).
          existing.kind = "required";
          existing.jdEvidence = cleanEvidence(segText) || existing.jdEvidence;
        }
      }
    }

    // If line had known skills but also extra unknown bullet token, try to capture remainder.
    // (kept conservative to avoid noise)
  }

  // de-dup unclassified case-insensitively, and exclude any that actually map to known labels.
  const seenUnclassified = new Set<string>();
  const cleanedUnclassified = unclassified.filter((item) => {
    const key = foldText(item);
    if (!key || seenUnclassified.has(key)) return false;
    seenUnclassified.add(key);
    // if it contains a known skill alias, don't list as unclassified
    ALIAS_PATTERN.lastIndex = 0;
    if (ALIAS_PATTERN.test(key)) return false;
    return true;
  });

  return {
    requirements: [...byCode.values()],
    unclassified: cleanedUnclassified,
  };
}
