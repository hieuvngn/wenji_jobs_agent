import type { CandidateProfile, JobPosting, JobQuery } from "../types";

export interface PlatformGateway {
  listJobs(query?: JobQuery): Promise<JobPosting[]>;
  getJob(listingId: string): Promise<JobPosting | null>;
  getCandidateProfile(): Promise<CandidateProfile>;
  close(): Promise<void>;
}
