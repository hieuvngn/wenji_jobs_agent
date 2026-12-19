import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError } from "../src/errors";
import {
  deleteSyncCache,
  readSnapshot,
  snapshotIsStale,
  snapshotPath,
  writeSnapshot,
  writeSyncedObject,
} from "../src/integration/sync-store";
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

describe("sync-store", () => {
  it("writes and reads a snapshot round-trip with 0600 permissions", () => {
    const syncDir = makeTempDir();
    expect(readSnapshot(syncDir)).toBeNull();

    const snapshot = makeSnapshot();
    writeSnapshot(syncDir, snapshot);

    expect(snapshotPath(syncDir)).toBe(path.join(syncDir, "snapshot.json"));
    expect(readSnapshot(syncDir)).toEqual(snapshot);
    expect(fs.statSync(snapshotPath(syncDir)).mode & 0o777).toBe(0o600);
  });

  it("accepts a null profile and empty jobs array", () => {
    const syncDir = makeTempDir();
    writeSnapshot(syncDir, makeSnapshot({ profile: null, jobs: [] }));
    const snapshot = readSnapshot(syncDir);
    expect(snapshot?.profile).toBeNull();
    expect(snapshot?.jobs).toEqual([]);
  });

  it("throws ConfigError for corrupt or invalid snapshots", () => {
    const syncDir = makeTempDir();
    fs.writeFileSync(snapshotPath(syncDir), "{not-json");
    expect(() => readSnapshot(syncDir)).toThrow(ConfigError);

    fs.writeFileSync(snapshotPath(syncDir), JSON.stringify({ version: 2 }));
    expect(() => readSnapshot(syncDir)).toThrow(ConfigError);

    fs.writeFileSync(snapshotPath(syncDir), JSON.stringify({ ...makeSnapshot(), account: {} }));
    expect(() => readSnapshot(syncDir)).toThrow(ConfigError);

    fs.writeFileSync(snapshotPath(syncDir), JSON.stringify({ ...makeSnapshot(), jobs: "nope" }));
    expect(() => readSnapshot(syncDir)).toThrow(ConfigError);
  });

  it("writes synced objects under objects/<owner>/... with 0600 permissions", () => {
    const syncDir = makeTempDir();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    writeSyncedObject(syncDir, "user-1", "user-1/cvs/main.pdf", bytes);

    const target = path.join(syncDir, "objects", "user-1", "cvs", "main.pdf");
    expect(fs.readFileSync(target)).toEqual(Buffer.from(bytes));
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
  });

  it("rejects object keys without the owner prefix or with traversal", () => {
    const syncDir = makeTempDir();
    const bytes = new Uint8Array([1]);
    expect(() => writeSyncedObject(syncDir, "user-1", "user-2/cvs/main.pdf", bytes)).toThrow();
    expect(() => writeSyncedObject(syncDir, "user-1", "user-1/../secret.pdf", bytes)).toThrow();
    expect(() => writeSyncedObject(syncDir, "user-1", "user-1\\secret.pdf", bytes)).toThrow();
    expect(() => writeSyncedObject(syncDir, "..", "user-1/x.pdf", bytes)).toThrow();
    expect(fs.existsSync(path.join(syncDir, "objects"))).toBe(false);
  });

  it("deletes the entire sync cache", () => {
    const syncDir = makeTempDir();
    writeSnapshot(syncDir, makeSnapshot());
    writeSyncedObject(syncDir, "user-1", "user-1/cvs/main.pdf", new Uint8Array([1]));
    deleteSyncCache(syncDir);
    expect(fs.existsSync(syncDir)).toBe(false);
    expect(() => deleteSyncCache(syncDir)).not.toThrow();
  });

  it("evaluates snapshot staleness at the TTL boundary", () => {
    const snapshot = makeSnapshot({ syncedAt: "2026-12-19T10:00:00.000Z" });
    const syncedAtMs = Date.parse(snapshot.syncedAt);
    const ttlMs = 15 * 60_000;

    expect(snapshotIsStale(null, 15, syncedAtMs)).toBe(true);
    expect(snapshotIsStale(snapshot, 15, syncedAtMs)).toBe(false);
    expect(snapshotIsStale(snapshot, 15, syncedAtMs + ttlMs - 1)).toBe(false);
    expect(snapshotIsStale(snapshot, 15, syncedAtMs + ttlMs)).toBe(true);
  });
});
