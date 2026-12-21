import { foldText } from "@/lib/text-fold";
import type { SkillSource } from "@/server/profile-intake/types";

export type MatchingConfig = {
  version: number;
  requiredWeight: number;
  preferredWeight: number;
};

export const DEFAULT_MATCHING_CONFIG: MatchingConfig = {
  version: 1,
  requiredWeight: 2,
  preferredWeight: 1,
};

export type RequirementKind = "required" | "preferred";

export type ClassifiedRequirement = {
  code: string;
  label: string;
  kind: RequirementKind;
  jdEvidence: string;
};

export type MatchingProfileSkill = {
  code: string;
  label: string;
  source: SkillSource;
  confirmed: boolean;
};

export type SkillMatchDisclosure =
  | "khớp từ bằng chứng trong CV"
  | "do bạn tự khai, chưa thấy trong CV"
  | "chưa thấy bằng chứng trong CV";

export type RequirementMatch = {
  code: string;
  label: string;
  kind: RequirementKind;
  jdEvidence: string;
  weight: number;
  matched: boolean;
  matchedSource: SkillSource | null;
  disclosure: SkillMatchDisclosure;
};

export type SkillMatchResult = {
  score: number | null;
  message: string | null;
  denominatorWeight: number;
  matchedWeight: number;
  requiredCoverage: { matched: number; total: number; percent: number };
  preferredCoverage: { matched: number; total: number; percent: number };
  matchedBySource: { cv_evidence: number; candidate_declared: number };
  requirements: RequirementMatch[];
  missingRequired: RequirementMatch[];
  missingPreferred: RequirementMatch[];
  unclassified: string[];
  configVersion: number;
};

function normalizeCode(code: string): string {
  return foldText(code).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function percent(matched: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((matched / total) * 100);
}

function weightFor(kind: RequirementKind, config: MatchingConfig): number {
  return kind === "required" ? config.requiredWeight : config.preferredWeight;
}

export function matchSkills(input: {
  requirements: ClassifiedRequirement[];
  profileSkills: MatchingProfileSkill[];
  config: MatchingConfig;
  unclassified?: string[];
}): SkillMatchResult {
  const { requirements, profileSkills, config } = input;
  const unclassified = [...(input.unclassified ?? [])];

  const byCode = new Map<string, MatchingProfileSkill>();
  for (const skill of profileSkills) {
    if (!skill.confirmed) continue;
    const key = normalizeCode(skill.code);
    const existing = byCode.get(key);
    // Prefer CV evidence over self-declared when both exist for same code.
    if (!existing || (existing.source === "candidate_declared" && skill.source === "cv_evidence")) {
      byCode.set(key, skill);
    }
  }

  const matches: RequirementMatch[] = requirements.map((req) => {
    const weight = weightFor(req.kind, config);
    const matchedSkill = byCode.get(normalizeCode(req.code));
    if (matchedSkill) {
      return {
        code: req.code,
        label: req.label,
        kind: req.kind,
        jdEvidence: req.jdEvidence,
        weight,
        matched: true,
        matchedSource: matchedSkill.source,
        disclosure:
          matchedSkill.source === "cv_evidence"
            ? "khớp từ bằng chứng trong CV"
            : "do bạn tự khai, chưa thấy trong CV",
      };
    }
    return {
      code: req.code,
      label: req.label,
      kind: req.kind,
      jdEvidence: req.jdEvidence,
      weight,
      matched: false,
      matchedSource: null,
      disclosure: "chưa thấy bằng chứng trong CV",
    };
  });

  const denominatorWeight = matches.reduce((sum, item) => sum + item.weight, 0);
  const matchedWeight = matches.reduce((sum, item) => sum + (item.matched ? item.weight : 0), 0);

  const required = matches.filter((item) => item.kind === "required");
  const preferred = matches.filter((item) => item.kind === "preferred");
  const requiredMatched = required.filter((item) => item.matched).length;
  const preferredMatched = preferred.filter((item) => item.matched).length;

  const matchedBySource = {
    cv_evidence: matches.filter((item) => item.matchedSource === "cv_evidence").length,
    candidate_declared: matches.filter((item) => item.matchedSource === "candidate_declared").length,
  };

  return {
    score: denominatorWeight === 0 ? null : Math.round((100 * matchedWeight) / denominatorWeight),
    message: denominatorWeight === 0 ? "Chưa đủ thông tin để đối chiếu" : null,
    denominatorWeight,
    matchedWeight,
    requiredCoverage: { matched: requiredMatched, total: required.length, percent: percent(requiredMatched, required.length) },
    preferredCoverage: { matched: preferredMatched, total: preferred.length, percent: percent(preferredMatched, preferred.length) },
    matchedBySource,
    requirements: matches,
    missingRequired: matches.filter((item) => item.kind === "required" && !item.matched),
    missingPreferred: matches.filter((item) => item.kind === "preferred" && !item.matched),
    unclassified,
    configVersion: config.version,
  };
}
