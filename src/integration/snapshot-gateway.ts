import { ConfigError, NotFoundError } from "../errors";
import type { CandidateProfile, JobPosting, JobQuery, SyncSnapshot } from "../types";
import { readSnapshot } from "./sync-store";
import type { PlatformGateway } from "./gateway";
import { applyLocalProfile, loadLocalProfile } from "../store/local-profile";

const MISSING_SNAPSHOT_MESSAGE =
  "Chưa có dữ liệu đồng bộ từ website. Chạy `job-agent account login` hoặc đăng nhập trong giao diện.";

export class SnapshotGateway implements PlatformGateway {
  constructor(
    private readonly syncDir: string,
    private readonly localProfileFile?: string,
  ) {}
  private load(): SyncSnapshot {
    let snapshot: SyncSnapshot | null;
    try {
      snapshot = readSnapshot(this.syncDir);
    } catch (error) {
      if (error instanceof ConfigError) {
        throw new ConfigError(`${MISSING_SNAPSHOT_MESSAGE} (${error.message})`);
      }
      throw error;
    }
    if (!snapshot) throw new ConfigError(MISSING_SNAPSHOT_MESSAGE);
    return snapshot;
  }
  private filterJobs(query: JobQuery = {}): JobPosting[] {
    const snapshot = this.load();
    const q = query.query?.trim().toLowerCase() ?? "";
    const loc = query.location?.trim().toLowerCase() ?? "";
    const source = query.source?.trim() ?? "";
    return snapshot.jobs
      .filter((job) => !source || job.source === source)
      .filter((job) => !loc || (job.location ?? "").toLowerCase().includes(loc))
      .filter((job) => !q || job.title.toLowerCase().includes(q) || job.company.toLowerCase().includes(q));
  }
  async listJobs(query: JobQuery = {}): Promise<JobPosting[]> {
    const limit = Math.min(200, Math.max(1, Math.floor(query.limit ?? 30)));
    const offset = Math.max(0, Math.floor(query.offset ?? 0));
    return this.filterJobs(query).slice(offset, offset + limit);
  }
  async countJobs(query: JobQuery = {}): Promise<number> {
    return this.filterJobs(query).length;
  }
  async getJob(listingId: string): Promise<JobPosting | null> {
    const snapshot = this.load();
    return snapshot.jobs.find((job) => job.id === listingId || job.listingId === listingId) ?? null;
  }
  async getCandidateProfile(): Promise<CandidateProfile> {
    const profile = this.load().profile;
    if (!profile) throw new NotFoundError("Tài khoản chưa có hồ sơ trên website.");
    if (!this.localProfileFile) return profile;
    const overrides = loadLocalProfile(this.localProfileFile);
    return Object.keys(overrides).length > 0 ? applyLocalProfile(profile, overrides) : profile;
  }
  async close(): Promise<void> {}
}
