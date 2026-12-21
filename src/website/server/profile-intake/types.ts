import type { SkillEvidence } from "@/server/skills/extract";
import type { LocationKind } from "@/server/taxonomy/v1";

export type SkillSource = "cv_evidence" | "candidate_declared";
export type CvLanguage = "vi" | "en";

export type ReviewSkill = {
  id: string;
  code: string;
  label: string;
  source: SkillSource;
  confirmed: boolean;
  confirmedAt: Date | null;
  evidence: SkillEvidence[];
};

export type CvRecord = {
  id: string;
  version: number;
  kind: "paste" | "pdf";
  content: string;
  language: CvLanguage;
  createdAt: Date;
};

export type ProfileTargetRole = {
  raw: string;
  code: string;
  label: string;
  industryGroup: string;
  taxonomyVersion: number;
};

export type ProfileLocation = {
  raw: string;
  code: string;
  label: string;
  kind: LocationKind;
  taxonomyVersion: number;
};

export type ProfileView = {
  ownerUserId: string;
  active: boolean;
  profileVersion: number;
  targetRole: ProfileTargetRole | null;
  location: ProfileLocation | null;
  desiredSalary: string | null;
  /** Spec 2026-12-12: opt-in to seeing mid+ levels in browse. */
  showSeniorLevels: boolean;
  cvLanguage: CvLanguage | null;
  cv: CvRecord | null;
  skills: ReviewSkill[];
  privacy: {
    noticeVersion: string | null;
    acceptedAt: Date | null;
  };
};

export type SnapshotSkill = {
  code: string;
  label: string;
  source: SkillSource;
  confirmed: boolean;
  confirmedAt: string | null;
  evidence: SkillEvidence[];
};

export type ProfileSnapshot = {
  targetRole: { raw: string; code: string; label: string; industryGroup: string; taxonomyVersion: number } | null;
  location: { raw: string; code: string; label: string; kind: LocationKind; taxonomyVersion: number } | null;
  desiredSalary: string | null;
  cvLanguage: CvLanguage | null;
  cvBaseVersion: number | null;
  skills: SnapshotSkill[];
  privacyNoticeVersion: string | null;
  active: boolean;
};

export type ProfileVersionRecord = {
  ownerUserId: string;
  version: number;
  snapshot: ProfileSnapshot;
  active: boolean;
  createdAt: Date;
};

export type SubmitPastedCvInput = {
  content: string;
  language?: CvLanguage;
};

export type ConfirmTargetRoleInput = {
  raw: string;
  code: string;
  taxonomyVersion: number;
};

export type ConfirmLocationInput = {
  raw: string;
  code: string;
  taxonomyVersion: number;
};

export type ResumeProfileImportInput = {
  /** Plain-text CV used as the candidate's base CV. */
  content: string;
  /** Skill labels authored in the resume builder; imported as confirmed. */
  skillLabels: string[];
  targetRole?: ConfirmTargetRoleInput;
  location?: ConfirmLocationInput;
};

export type ResumeProfileImportResult = {
  cv: CvRecord;
  skillCount: number;
  targetRole: boolean;
  location: boolean;
};

export type ProfileIntakeErrorCode =
  | "PRIVACY_NOTICE_REQUIRED"
  | "EMPTY_CV"
  | "TARGET_ROLE_REQUIRED"
  | "LOCATION_REQUIRED"
  | "INVALID_TAXONOMY_TERM"
  | "SKILL_EXISTS"
  | "EMPTY_SKILL_LABEL"
  | "NOT_FOUND";
