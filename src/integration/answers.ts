import fs from "node:fs";
import { AgentError } from "../errors";
import type { CandidateProfile } from "../types";
import { atomicWriteFile, redactSecrets } from "../store/secrets";
import { parseResumeData } from "@/lib/resume/schema";

export type AnswersMap = Record<string, string>;

const ANSWER_KEY_RE = /^[a-zA-Z0-9_.-]{1,60}$/;

export function loadAnswers(filePath: string): AnswersMap {
  if (!fs.existsSync(filePath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new AgentError("ANSWERS_ERROR", `Cannot parse answers file ${filePath}: ${(error as Error).message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: AnswersMap = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return out;
}

export function saveAnswers(filePath: string, answers: AnswersMap): void {
  const clean: AnswersMap = {};
  for (const [key, value] of Object.entries(answers)) {
    if (!ANSWER_KEY_RE.test(key)) {
      throw new AgentError("ANSWERS_ERROR", `Invalid answer key "${key}".`);
    }
    if (value.trim()) clean[key] = value.trim();
  }
  atomicWriteFile(filePath, `${JSON.stringify(clean, null, 2)}\n`, 0o600);
}

export function setAnswer(filePath: string, key: string, value: string): void {
  if (!ANSWER_KEY_RE.test(key)) {
    throw new AgentError("ANSWERS_ERROR", "Answer key may contain only letters, digits, dot, dash and underscore.");
  }
  const answers = loadAnswers(filePath);
  const trimmed = value.trim();
  if (!trimmed) {
    delete answers[key];
  } else {
    answers[key] = trimmed;
  }
  saveAnswers(filePath, answers);
}

export function unsetAnswer(filePath: string, key: string): boolean {
  const answers = loadAnswers(filePath);
  if (!(key in answers)) return false;
  delete answers[key];
  saveAnswers(filePath, answers);
  return true;
}

/** Derive non-secret answers from the candidate profile (resume basics + targets). */
export function deriveProfileAnswers(profile: CandidateProfile, extra: AnswersMap = {}): AnswersMap {
  const derived: AnswersMap = {};
  const latestDoc = profile.resumeDocuments[0];
  if (latestDoc) {
    try {
      const data = parseResumeData(latestDoc.data);
      const basics = data.basics;
      if (basics.name.trim()) derived.full_name = basics.name.trim();
      if (basics.email.trim()) derived.email = basics.email.trim();
      if (basics.phone.trim()) derived.phone = basics.phone.trim();
      if (basics.location.trim()) derived.location = basics.location.trim();
      if (basics.headline.trim()) derived.headline = basics.headline.trim();
      const website = basics.website.label || basics.website.url;
      if (website.trim()) derived.website = website.trim();
    } catch {
      // ignore unparseable resume data
    }
  }
  if (profile.email && !derived.email) derived.email = profile.email;
  if (profile.name && !derived.full_name) derived.full_name = profile.name;
  if (profile.targetRole) derived.target_role = profile.targetRole;
  if (profile.targetLocation) derived.preferred_location = profile.targetLocation;
  if (profile.desiredSalary) derived.desired_salary = profile.desiredSalary;
  for (const [key, value] of Object.entries(extra)) {
    if (value.trim()) derived[key] = value.trim();
  }
  return derived;
}

export function mergeAnswers(profile: CandidateProfile, saved: AnswersMap, extra: AnswersMap = {}): AnswersMap {
  return { ...deriveProfileAnswers(profile, extra), ...saved };
}

export function formatAnswersText(answers: AnswersMap, secrets: readonly string[] = []): string {
  const lines = Object.entries(answers)
    .filter(([, value]) => value.trim())
    .map(([key, value]) => `${key}: ${value}`);
  return redactSecrets(lines.join("\n"), secrets).slice(0, 6000);
}
