import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ConfigError } from "../errors";
import { atomicWriteFile } from "../store/secrets";
import type { SyncSnapshot } from "../types";

export function snapshotPath(syncDir: string): string {
  return path.join(syncDir, "snapshot.json");
}

function validateSnapshot(value: unknown, filePath: string): SyncSnapshot {
  const fail = (reason: string): never => {
    throw new ConfigError(`Invalid sync snapshot at ${filePath}: ${reason}`);
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("expected an object");
  const record = value as Record<string, unknown>;
  if (record.version !== 1) fail("version must be 1");
  if (typeof record.siteUrl !== "string") fail("siteUrl must be a string");
  if (typeof record.syncedAt !== "string") fail("syncedAt must be a string");
  const account = record.account;
  if (!account || typeof account !== "object" || Array.isArray(account)) fail("account must be an object");
  if (typeof (account as Record<string, unknown>).id !== "string") fail("account.id must be a string");
  const profile = record.profile;
  if (profile !== null && (typeof profile !== "object" || Array.isArray(profile))) {
    fail("profile must be null or an object");
  }
  if (!Array.isArray(record.jobs)) fail("jobs must be an array");
  return value as SyncSnapshot;
}

export function readSnapshot(syncDir: string): SyncSnapshot | null {
  const filePath = snapshotPath(syncDir);
  if (!fs.existsSync(filePath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new ConfigError(`Cannot parse sync snapshot at ${filePath}: ${(error as Error).message}`);
  }
  return validateSnapshot(parsed, filePath);
}

export function writeSnapshot(syncDir: string, snapshot: SyncSnapshot): void {
  atomicWriteFile(snapshotPath(syncDir), `${JSON.stringify(snapshot, null, 2)}\n`, 0o600);
}

function atomicWriteBytes(filePath: string, bytes: Uint8Array, mode = 0o600): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tempPath, bytes, { mode });
  try {
    fs.renameSync(tempPath, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch {
      // Best effort on filesystems without POSIX permissions.
    }
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw error;
  }
}

export function writeSyncedObject(
  syncDir: string,
  ownerUserId: string,
  objectKey: string,
  bytes: Uint8Array,
): void {
  if (
    !ownerUserId ||
    ownerUserId === "." ||
    ownerUserId.includes("..") ||
    /[\\/]/.test(ownerUserId)
  ) {
    throw new ConfigError(`Invalid sync owner id: ${JSON.stringify(ownerUserId)}`);
  }
  if (
    typeof objectKey !== "string" ||
    objectKey.includes("\\") ||
    objectKey.includes("..") ||
    !objectKey.startsWith(`${ownerUserId}/`) ||
    objectKey.length <= ownerUserId.length + 1
  ) {
    throw new ConfigError(`Invalid sync object key: ${JSON.stringify(objectKey)}`);
  }
  const objectsRoot = path.resolve(syncDir, "objects");
  const target = path.resolve(objectsRoot, objectKey);
  if (!target.startsWith(`${objectsRoot}${path.sep}`)) {
    throw new ConfigError(`Invalid sync object key: ${JSON.stringify(objectKey)}`);
  }
  atomicWriteBytes(target, bytes, 0o600);
}

export function deleteSyncCache(syncDir: string): void {
  fs.rmSync(syncDir, { recursive: true, force: true });
}

export function snapshotIsStale(
  snapshot: SyncSnapshot | null,
  ttlMinutes: number,
  now: number = Date.now(),
): boolean {
  if (!snapshot) return true;
  const syncedAtMs = Date.parse(snapshot.syncedAt);
  if (Number.isNaN(syncedAtMs)) return true;
  return now - syncedAtMs >= ttlMinutes * 60_000;
}
