/**
 * Domain types for the standalone Personal AI Job Application Tool.
 * Nothing in this package imports the Next.js runtime; the integration layer
 * reads project data read-only and reuses pure library modules.
 */

export type ApplicationStatus =
  | "pending"
  | "processing"
  | "applied"
  | "failed"
  | "requires_action"
  | "skipped";

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending: "Pending",
  processing: "Processing",
  applied: "Applied",
  failed: "Failed",
  requires_action: "Requires Action",
  skipped: "Skipped",
};

export const APPLICATION_STATUSES: ApplicationStatus[] = [
  "pending",
  "processing",
  "applied",
  "failed",
  "requires_action",
  "skipped",
];

/** A public job listing read from the existing project's job pool. */
export type JobPosting = {
  id: string;
  listingId: string | null;
  jobId: string | null;
  source: string;
  externalId: string | null;
  url: string;
  title: string;
  company: string;
  location: string | null;
  description: string | null;
  jdDescription: string | null;
  jdRequirements: string | null;
  jdBenefits: string | null;
  salary: unknown;
  postedAt: string | null;
  validThrough: string | null;
  lifecycleStatus: string;
};

export type JobQuery = {
  query?: string;
  source?: string;
  location?: string;
  limit?: number;
  offset?: number;
};

export type CandidateSkill = {
  code: string;
  label: string;
  source: "cv_evidence" | "candidate_declared" | string;
  confirmed: boolean;
};

export type ResumePdfExportRow = {
  documentId: string;
  documentVersion: number;
  templateId: string;
  objectKey: string;
};

export type CandidateProfile = {
  ownerUserId: string;
  email: string | null;
  name: string | null;
  targetRole: string | null;
  targetLocation: string | null;
  desiredSalary: string | null;
  active: boolean;
  profileVersion: number;
  cvLanguage: string | null;
  skills: CandidateSkill[];
  cvBase: {
    id: string;
    version: number;
    kind: string;
    content: string;
    language: string;
    originalObjectKey: string | null;
  } | null;
  resumeDocuments: Array<{
    id: string;
    title: string;
    language: string;
    templateId: string;
    currentVersion: number;
    updatedAt: string;
    data: unknown;
  }>;
  pdfExports: ResumePdfExportRow[];
  cvText: string | null;
};

export type SyncAccount = {
  id: string;
  email: string | null;
  name: string | null;
};

export type SyncSnapshot = {
  version: 1;
  siteUrl: string;
  syncedAt: string;
  account: SyncAccount;
  profile: CandidateProfile | null;
  jobs: JobPosting[];
};

export type CvAttachment = {
  kind: "resume_pdf" | "cv_upload" | "cv_text_render" | "custom";
  path: string;
  sha256: string;
  label: string;
  documentId?: string;
  version?: number;
};

export type DeterministicMatch = {
  skillScore: number | null;
  message: string | null;
  matchedSkills: string[];
  missingRequired: string[];
  missingPreferred: string[];
  requiredCoverage: { matched: number; total: number; percent: number };
  preferredCoverage: { matched: number; total: number; percent: number };
  unclassified: string[];
};

export type AiMatch = {
  score: number;
  reason: string;
  matchedSkills: string[];
  missingSkills: string[];
};

export type MatchResult = {
  jobRef: string;
  listingId: string | null;
  source: string;
  title: string;
  company: string;
  deterministic: DeterministicMatch;
  ai: AiMatch | null;
  /** 0-100 normalized value used to sort recommendations. */
  bestScore: number;
  method: "deterministic" | "ai";
  computedAt: string;
};

export type JobSnapshot = {
  listingId: string | null;
  jobId: string | null;
  source: string;
  externalId: string | null;
  title: string;
  company: string;
  location: string | null;
  url: string;
  applyUrl: string;
  salary: unknown;
  postedAt: string | null;
  validThrough: string | null;
};

export type ConfirmationProof = {
  verdict: "submitted" | "rejected" | "next_step" | "unknown";
  evidence: string;
  finalUrl: string;
  screenshotPath: string;
  pageTextExcerpt: string;
  checkedAt: string;
};

export type StatusHistoryEntry = {
  at: string;
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  reason?: string;
  note?: string;
};

export type ApplicationRecord = {
  /** Stable key: listingId when available, otherwise `url:<sha1>`. */
  id: string;
  job: JobSnapshot;
  platform: string;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  submitAttemptedAt?: string;
  submitAttempts: number;
  cvUsed?: {
    kind: CvAttachment["kind"];
    sourcePath: string;
    sha256: string;
    label: string;
    documentId?: string;
  };
  reason?: string;
  error?: string;
  confirmation?: ConfirmationProof;
  dryRun?: boolean;
  steps?: number;
  notes?: string;
  history: StatusHistoryEntry[];
};

export type SubmissionLogEntry = {
  at: string;
  jobRef: string;
  source: string;
};

export type StateFile = {
  version: 1;
  jobs: Record<string, JobSnapshot>;
  matches: Record<string, MatchResult>;
  applications: Record<string, ApplicationRecord>;
  submissionLog: SubmissionLogEntry[];
};

export const BROWSER_ENGINES = ["firefox", "chrome", "brave"] as const;
export type BrowserEngine = (typeof BROWSER_ENGINES)[number];

export type BrowserRuntimeConfig = {
  engine: BrowserEngine;
  executablePath: string | null;
  profileDir: string;
};

export const LLM_PROVIDERS = ["openai", "anthropic", "google", "custom"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export const LLM_API_FORMATS = ["openai", "anthropic"] as const;
export type LlmApiFormat = (typeof LLM_API_FORMATS)[number];

export type LlmProviderConfig = {
  provider: LlmProvider;
  apiFormat: LlmApiFormat;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  matchModel: string;
  timeoutMs: number;
};

export type RuntimeConfig = {
  repoRoot: string;
  packageRoot: string;
  homeDir: string;
  statePath: string;
  answersPath: string;
  secretsPath: string;
  secretKeyPath: string;
  browser: BrowserRuntimeConfig;
  proofsDir: string;
  cvDir: string;
  logsDir: string;
  siteUrl: string;
  syncDir: string;
  syncObjectsDir: string;
  syncTtlMinutes: number;
  llm: LlmProviderConfig;
  maxApplicationsPerHour: number;
  maxApplicationsPerDay: number;
  maxFormSteps: number;
  autoSubmit: boolean;
  dryRun: boolean;
  delayBetweenJobsMs: number;
};
