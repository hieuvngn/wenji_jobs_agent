import fs from "node:fs";
import path from "node:path";
import { ConfigError } from "../errors";
import { atomicWriteFile } from "./secrets";
import type { CandidateProfile } from "../types";

export const LOCAL_PROFILE_FIELDS = [
  "name",
  "email",
  "phone",
  "location",
  "headline",
  "website",
  "targetRole",
  "targetLocation",
  "desiredSalary",
] as const;

export type LocalProfileField = (typeof LOCAL_PROFILE_FIELDS)[number];
export type LocalProfileOverrides = Partial<Record<LocalProfileField, string>>;

const PROFILE_FIELD_MAX = 500;

export function localProfilePath(homeDir: string): string {
  return path.join(homeDir, "profile.local.json");
}

export function loadLocalProfile(filePath: string): LocalProfileOverrides {
  if (!fs.existsSync(filePath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new ConfigError(`Cannot parse local profile file ${filePath}: ${(error as Error).message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ConfigError(`Local profile file ${filePath} must be a JSON object.`);
  }
  const out: LocalProfileOverrides = {};
  for (const field of LOCAL_PROFILE_FIELDS) {
    const raw = (parsed as Record<string, unknown>)[field];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string") throw new ConfigError(`Local profile field "${field}" must be a string.`);
    const value = raw.trim();
    if (value) out[field] = value.slice(0, PROFILE_FIELD_MAX);
  }
  return out;
}

export function saveLocalProfileFile(filePath: string, input: Record<string, unknown>): LocalProfileOverrides {
  const overrides: LocalProfileOverrides = { ...loadLocalProfile(filePath) };
  for (const field of LOCAL_PROFILE_FIELDS) {
    const raw = input[field];
    if (raw === undefined) continue;
    if (raw === null) {
      delete overrides[field];
      continue;
    }
    if (typeof raw !== "string") throw new ConfigError(`Trường hồ sơ "${field}" phải là chuỗi.`);
    const value = raw.trim();
    if (!value) {
      delete overrides[field];
      continue;
    }
    if (value.length > PROFILE_FIELD_MAX) {
      throw new ConfigError(`Trường hồ sơ "${field}" quá dài (tối đa ${PROFILE_FIELD_MAX} ký tự).`);
    }
    overrides[field] = value;
  }
  if (Object.keys(overrides).length === 0) {
    resetLocalProfileFile(filePath);
    return {};
  }
  atomicWriteFile(filePath, `${JSON.stringify(overrides, null, 2)}\n`, 0o600);
  return overrides;
}

export function resetLocalProfileFile(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // best effort
  }
}

export function applyLocalProfile(profile: CandidateProfile, overrides: LocalProfileOverrides): CandidateProfile {
  return {
    ...profile,
    ...(overrides.name !== undefined ? { name: overrides.name } : {}),
    ...(overrides.email !== undefined ? { email: overrides.email } : {}),
    ...(overrides.targetRole !== undefined ? { targetRole: overrides.targetRole } : {}),
    ...(overrides.targetLocation !== undefined ? { targetLocation: overrides.targetLocation } : {}),
    ...(overrides.desiredSalary !== undefined ? { desiredSalary: overrides.desiredSalary } : {}),
  };
}

/** Mapping of local profile edits to application-form answers (never synced to the website). */
export function localProfileAnswerOverrides(overrides: LocalProfileOverrides): Record<string, string> {
  const answers: Record<string, string> = {};
  if (overrides.name !== undefined) answers.full_name = overrides.name;
  if (overrides.email !== undefined) answers.email = overrides.email;
  if (overrides.phone !== undefined) answers.phone = overrides.phone;
  if (overrides.location !== undefined) answers.location = overrides.location;
  if (overrides.headline !== undefined) answers.headline = overrides.headline;
  if (overrides.website !== undefined) answers.website = overrides.website;
  if (overrides.targetRole !== undefined) answers.target_role = overrides.targetRole;
  if (overrides.targetLocation !== undefined) answers.preferred_location = overrides.targetLocation;
  if (overrides.desiredSalary !== undefined) answers.desired_salary = overrides.desiredSalary;
  return answers;
}
