/**
 * CvTailoring draft types (FR-C2/FR-C2A/FR-C2B/FR-C3, spec §12A).
 * PDF rendering is ticket 10: it consumes a draft version through
 * `assertExportable` on the service and never writes claims itself.
 */

export const CLAIM_SECTIONS = ["summary", "experience", "projects", "skills", "education"] as const;
export type ClaimSection = (typeof CLAIM_SECTIONS)[number];

export const CLAIM_TYPES = ["fact", "paraphrase", "quantitative"] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

export const CLAIM_SOURCES = [
  "cv_evidence",
  "candidate_declared_confirmed",
  "candidate_declared_unconfirmed",
  "candidate_edited",
] as const;
export type ClaimSource = (typeof CLAIM_SOURCES)[number];

export type ClaimEvidence = {
  quote: string;
  /** Offsets into the base CV text; null for candidate-declared skill evidence. */
  start: number | null;
  end: number | null;
  source: "cv_evidence" | "candidate_declared_confirmed";
  skillCode?: string;
};

/** One claim as returned by the drafting LLM (pre-gate input). */
export type TailoringClaimInput = {
  text: string;
  type: ClaimType;
  section: ClaimSection;
  source: ClaimSource;
  evidenceQuotes: string[];
};

/** A claim that survived the three-layer gate, with its evidence map entry. */
export type DraftClaim = {
  id: string;
  text: string;
  type: ClaimType;
  section: ClaimSection;
  source: ClaimSource;
  evidence: ClaimEvidence[];
  traceable: boolean;
  needsResponsibilityConfirmation: boolean;
};

/** An AI claim removed by the gate, kept with its reasons for explainability. */
export type BlockedClaim = {
  text: string;
  type: ClaimType;
  section: ClaimSection;
  source: ClaimSource;
  reasons: string[];
};

export type DraftSkill = {
  code: string;
  label: string;
  source: "cv_evidence" | "candidate_declared_confirmed";
  /** Preview label (FR-C2B): declared skills are labelled as self-declared. */
  sourceLabel: string;
};

export type ClaimEvidenceMapEntry = {
  claimId: string;
  source: ClaimSource;
  evidence: ClaimEvidence[];
};

/** Durable gated payload written to the LLM result store before quota commit. */
export type TailoringResultPayload = {
  listingId: string;
  jobId: string;
  profileVersion: number;
  cvBaseId: string;
  cvBaseVersion: number;
  listingVersion: number;
  entailmentPromptVersion: string;
  claims: Omit<DraftClaim, "id">[];
  blockedClaims: BlockedClaim[];
  skills: DraftSkill[];
};

export type DraftView = {
  id: string;
  listingId: string;
  jobId: string;
  idempotencyKey: string;
  profileVersion: number;
  cvBaseId: string;
  cvBaseVersion: number;
  listingVersion: number;
  provider: string;
  model: string;
  promptVersion: string;
  version: number;
  currentVersion: number;
  origin: "ai_generated" | "candidate_edited";
  claims: DraftClaim[];
  blockedClaims: BlockedClaim[];
  skills: DraftSkill[];
  claimEvidenceMap: ClaimEvidenceMapEntry[];
  responsibilityConfirmedAt: Date | null;
  needsResponsibilityConfirmation: boolean;
  exportBlocked: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type EditClaimPatch = {
  claimId: string;
  text: string;
  section?: ClaimSection;
  evidenceQuotes?: string[];
};

export type AddedClaim = {
  text: string;
  section: ClaimSection;
  type?: ClaimType;
  evidenceQuotes?: string[];
};
