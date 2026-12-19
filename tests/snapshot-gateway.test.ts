import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, NotFoundError } from "../src/errors";
import type { PlatformGateway } from "../src/integration/gateway";
import { SnapshotGateway } from "../src/integration/snapshot-gateway";
import { snapshotPath, writeSnapshot } from "../src/integration/sync-store";
import { loadLocalProfile, localProfilePath, saveLocalProfileFile } from "../src/store/local-profile";
import type { SyncSnapshot } from "../src/types";
import { makeJob, makeProfile, makeTempDir } from "./helpers";

function makeSnapshot(overrides: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return {
    version: 1,
    siteUrl: "https://jobs.example",
    syncedAt: "2026-12-19T10:00:00.000Z",
    account: { id: "user-1", email: "candidate@example.com", name: "Nguyễn Văn A" },
    profile: makeProfile(),
    jobs: [makeJob()],
    ...overrides,
  };
}

function gatewayWithSnapshot(snapshot: SyncSnapshot = makeSnapshot()): SnapshotGateway {
  const syncDir = makeTempDir();
  writeSnapshot(syncDir, snapshot);
  return new SnapshotGateway(syncDir);
}

describe("SnapshotGateway", () => {
  it("lists jobs filtered by title or company case-insensitively", async () => {
    const gateway: PlatformGateway = gatewayWithSnapshot(
      makeSnapshot({
        jobs: [
          makeJob({ id: "a", listingId: "a", title: "Senior Accountant", company: "Acme" }),
          makeJob({ id: "b", listingId: "b", title: "Developer", company: "Beta Accountant" }),
          makeJob({ id: "c", listingId: "c", title: "Designer", company: "Gamma" }),
        ],
      }),
    );
    expect((await gateway.listJobs({ query: "accountant" })).map((job) => job.id)).toEqual(["a", "b"]);
    expect((await gateway.listJobs({ query: "  DESIGNER  " })).map((job) => job.id)).toEqual(["c"]);
    expect((await gateway.listJobs()).map((job) => job.id)).toEqual(["a", "b", "c"]);
  });

  it("filters by exact source, case-insensitive location, and treats null location as non-matching", async () => {
    const gateway = gatewayWithSnapshot(
      makeSnapshot({
        jobs: [
          makeJob({ id: "a", listingId: "a", source: "careerviet", location: "Hồ Chí Minh" }),
          makeJob({ id: "b", listingId: "b", source: "topcv", location: "Hà Nội" }),
          makeJob({ id: "c", listingId: "c", source: "careerviet", location: null }),
        ],
      }),
    );
    expect((await gateway.listJobs({ source: "careerviet" })).map((job) => job.id)).toEqual(["a", "c"]);
    expect((await gateway.listJobs({ source: "CareerViet" })).map((job) => job.id)).toEqual([]);
    expect((await gateway.listJobs({ location: "hồ chí minh" })).map((job) => job.id)).toEqual(["a"]);
    expect((await gateway.listJobs({ location: "hồ chí" })).map((job) => job.id)).toEqual(["a"]);
  });

  it("clamps limit between 1 and 200 and floors fractional values", async () => {
    const jobs = Array.from({ length: 205 }, (_, index) =>
      makeJob({ id: `job-${index}`, listingId: `job-${index}` }),
    );
    const gateway = gatewayWithSnapshot(makeSnapshot({ jobs }));

    expect(await gateway.listJobs({ limit: 0 })).toHaveLength(1);
    expect(await gateway.listJobs({ limit: -5 })).toHaveLength(1);
    expect(await gateway.listJobs({ limit: 2.9 })).toHaveLength(2);
    expect(await gateway.listJobs({ limit: 1000 })).toHaveLength(200);
    expect(await gateway.listJobs()).toHaveLength(30);
  });

  it("paginates with offset and counts matching jobs", async () => {
    const jobs = Array.from({ length: 35 }, (_, index) =>
      makeJob({ id: `job-${index}`, listingId: `job-${index}`, source: index < 30 ? "careerviet" : "topcv" }),
    );
    const gateway = gatewayWithSnapshot(makeSnapshot({ jobs }));

    expect((await gateway.listJobs({ limit: 10, offset: 0 })).map((job) => job.id)).toEqual(
      jobs.slice(0, 10).map((job) => job.id),
    );
    expect((await gateway.listJobs({ limit: 10, offset: 30 })).map((job) => job.id)).toEqual(
      jobs.slice(30, 35).map((job) => job.id),
    );
    expect(await gateway.listJobs({ limit: 10, offset: -5 })).toHaveLength(10);
    expect(await gateway.countJobs()).toBe(35);
    expect(await gateway.countJobs({ source: "topcv" })).toBe(5);
    expect(await gateway.countJobs({ source: "unknown" })).toBe(0);
  });

  it("gets a job by listingId or id and returns null when missing", async () => {
    const gateway = gatewayWithSnapshot(
      makeSnapshot({
        jobs: [
          makeJob({ id: "uuid-1", listingId: "listing-1" }),
          makeJob({ id: "uuid-2", listingId: null }),
        ],
      }),
    );
    expect((await gateway.getJob("listing-1"))?.id).toBe("uuid-1");
    expect((await gateway.getJob("uuid-1"))?.listingId).toBe("listing-1");
    expect((await gateway.getJob("uuid-2"))?.id).toBe("uuid-2");
    expect(await gateway.getJob("missing")).toBeNull();
  });

  it("throws ConfigError pointing to account login when no snapshot exists", async () => {
    const gateway = new SnapshotGateway(makeTempDir());
    await expect(gateway.listJobs()).rejects.toThrow(ConfigError);
    await expect(gateway.listJobs()).rejects.toThrow(/account login/);
    await expect(gateway.getJob("anything")).rejects.toThrow(ConfigError);
    await expect(gateway.getCandidateProfile()).rejects.toThrow(ConfigError);
  });

  it("throws ConfigError for a corrupt snapshot", async () => {
    const syncDir = makeTempDir();
    fs.writeFileSync(snapshotPath(syncDir), "{not-json");
    const gateway = new SnapshotGateway(syncDir);
    await expect(gateway.listJobs()).rejects.toThrow(ConfigError);
    await expect(gateway.listJobs()).rejects.toThrow(/Chưa có dữ liệu đồng bộ từ website/);
    await expect(gateway.listJobs()).rejects.toThrow(/account login/);
  });

  it("throws NotFoundError when the snapshot has no candidate profile", async () => {
    const gateway = gatewayWithSnapshot(makeSnapshot({ profile: null }));
    await expect(gateway.getCandidateProfile()).rejects.toThrow(NotFoundError);
  });

  it("returns the candidate profile from the snapshot", async () => {
    const profile = makeProfile();
    const gateway = gatewayWithSnapshot(makeSnapshot({ profile }));
    expect(await gateway.getCandidateProfile()).toEqual(profile);
  });

  it("merges local profile overrides without changing the synced snapshot", async () => {
    const syncDir = makeTempDir();
    writeSnapshot(syncDir, makeSnapshot({ profile: makeProfile() }));
    const homeDir = makeTempDir();
    const localPath = localProfilePath(homeDir);
    saveLocalProfileFile(localPath, {
      name: "Tên Trên Máy",
      email: "local@example.com",
      targetRole: "Backend Developer",
      targetLocation: "Remote",
      desiredSalary: "35 triệu",
    });

    const gateway = new SnapshotGateway(syncDir, localPath);
    const profile = await gateway.getCandidateProfile();
    expect(profile.name).toBe("Tên Trên Máy");
    expect(profile.email).toBe("local@example.com");
    expect(profile.targetRole).toBe("Backend Developer");
    expect(profile.targetLocation).toBe("Remote");
    expect(profile.desiredSalary).toBe("35 triệu");
    expect(profile.skills).toEqual(makeProfile().skills);
    expect(loadLocalProfile(localPath).name).toBe("Tên Trên Máy");

    const rawSnapshot = JSON.parse(fs.readFileSync(snapshotPath(syncDir), "utf8")) as SyncSnapshot;
    expect(rawSnapshot.profile?.name).toBe("Nguyễn Văn A");
  });

  it("closes without error", async () => {
    const gateway = gatewayWithSnapshot();
    await expect(gateway.close()).resolves.toBeUndefined();
  });
});
