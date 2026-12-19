import type { CandidateProfile, JobPosting, JobQuery } from "../types";

export interface PlatformGateway {
  listJobs(query?: JobQuery): Promise<JobPosting[]>;
  countJobs(query?: JobQuery): Promise<number>;
  getJob(listingId: string): Promise<JobPosting | null>;
  getCandidateProfile(): Promise<CandidateProfile>;
  close(): Promise<void>;
}
