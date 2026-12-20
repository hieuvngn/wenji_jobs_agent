import type { JobPosting } from "../types";

export type SupportLevel = "A" | "B" | "C" | "D" | "E" | "generic";

export type VerificationStatus =
  | "form-public-checked"
  | "login-required-checked"
  | "anti-bot-checked"
  | "redirect-unverified"
  | "manual-only-checked"
  | "generic-unverified"
  | "submit-verified";

export type PlatformAdapter = {
  /** Stable adapter id, also accepted by `job-agent login <id>`. */
  id: string;
  label: string;
  /** Project source ids this adapter serves (from src/server/sources). */
  sources: string[];
  /** Hostnames (suffix-matched, including subdomains). */
  hosts: string[];
  /** Optional known login page; when absent the login command opens the site root. */
  loginUrl?: string;
  /** Extra URL patterns that indicate a login wall. */
  loginUrlPatterns?: RegExp[];
  /** Optional deterministic override for the application entry URL. */
  resolveApplyUrl?: (job: JobPosting) => string;
  /** Site-specific prompt guidance for the LLM form filler. */
  guidance: string;
  supportLevel: SupportLevel;
  requiresLogin: boolean | "unknown";
  /** True when the site has no usable public form and the tool should only open the page manually. */
  manualOnly?: boolean;
  verification: VerificationStatus;
  notes: string;
};
