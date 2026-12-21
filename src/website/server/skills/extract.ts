import { foldText, foldWithMap } from "@/lib/text-fold";
import { SKILL_LEXICON, type SkillLexiconEntry } from "./lexicon";

export type SkillEvidence = {
  quote: string;
  start: number;
  end: number;
};

export type ExtractedSkill = {
  code: string;
  label: string;
  category: SkillLexiconEntry["category"];
  source: "cv_evidence";
  evidence: SkillEvidence[];
};

type AliasIndex = {
  entry: SkillLexiconEntry;
  alias: string;
};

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

function quoteForSpan(text: string, start: number, end: number): string {
  const lineStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lineEnd = text.indexOf("\n", end);
  return text
    .slice(lineStart, lineEnd === -1 ? text.length : lineEnd)
    .trim()
    .slice(0, 500);
}

/**
 * Deterministic CV skill extraction with evidence spans.
 * No network, no LLM: the same CV text always yields the same skills.
 */
export function extractSkillsWithEvidence(text: string): ExtractedSkill[] {
  if (!text.trim()) return [];

  const { folded, map } = foldWithMap(text);
  const byCode = new Map<string, ExtractedSkill>();

  for (const match of folded.matchAll(ALIAS_PATTERN)) {
    const foldedStart = match.index ?? 0;
    const foldedEnd = foldedStart + match[0].length;
    const originalStart = map[foldedStart];
    const lastOriginalIndex = map[foldedEnd - 1];
    if (originalStart === undefined || lastOriginalIndex === undefined) continue;

    const originalCodePoint = text.codePointAt(lastOriginalIndex);
    const originalEnd =
      lastOriginalIndex + (originalCodePoint === undefined ? 1 : String.fromCodePoint(originalCodePoint).length);

    const alias = ALIAS_LOOKUP.get(match[0].toLowerCase());
    if (!alias) continue;

    const existing = byCode.get(alias.entry.code);
    const evidence: SkillEvidence = {
      quote: quoteForSpan(text, originalStart, originalEnd),
      start: originalStart,
      end: originalEnd,
    };

    if (existing) {
      if (existing.evidence.length < 3) existing.evidence.push(evidence);
      continue;
    }

    byCode.set(alias.entry.code, {
      code: alias.entry.code,
      label: alias.entry.label,
      category: alias.entry.category,
      source: "cv_evidence",
      evidence: [evidence],
    });
  }

  return [...byCode.values()];
}
