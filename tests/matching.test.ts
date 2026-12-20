import { describe, expect, it } from "vitest";
import { evaluateDeterministic, recommendJobs } from "../src/matching/engine";
import { makeJob, makeProfile, ScriptedLlmClient, toolCallResponse } from "./helpers";

describe("matching engine", () => {
  it("computes deterministic skill match using only confirmed skills", () => {
    const job = makeJob({
      jdDescription: null,
      description: "Yêu cầu công việc:\n- JavaScript\n- React\n- Docker",
      jdRequirements: null,
      jdBenefits: null,
    });
    const result = evaluateDeterministic(job, makeProfile());
    expect(result.skillScore).toBe(67);
    expect(result.matchedSkills).toEqual(["JavaScript", "Docker"]);
    expect(result.missingRequired).toEqual(["React"]);
    expect(result.requiredCoverage).toEqual({ matched: 2, total: 3, percent: 67 });
    expect(result.unclassified).toEqual([]);
  });

  it("returns null score when no recognized requirements exist", () => {
    const job = makeJob({ description: "Mô tả chung chung", jdDescription: null, jdRequirements: null, jdBenefits: null });
    const result = evaluateDeterministic(job, makeProfile());
    expect(result.skillScore).toBeNull();
    expect(result.message).toBeTruthy();
  });

  it("ranks jobs by AI score when an LLM is available and keeps deterministic fallback on errors", async () => {
    const jobA = makeJob({
      listingId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      url: "https://example.com/a",
      title: "React Developer",
      jdDescription: null,
      jdBenefits: null,
      description: null,
      jdRequirements: "Yêu cầu:\n- JavaScript\n- Docker",
    });
    const jobB = makeJob({
      listingId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      url: "https://example.com/b",
      jobId: "job-b",
      title: "Docker Engineer",
      jdDescription: null,
      jdBenefits: null,
      description: null,
      jdRequirements: "Yêu cầu:\n- React\n- Docker",
    });
    const profile = makeProfile();
    const llm = new ScriptedLlmClient();
    llm.enqueueStructured(
      {
        score: 4,
        reason: "Strong fit",
        matchedSkills: ["JavaScript"],
        missingSkills: ["React"],
      },
      () => {
        throw new Error("provider timeout");
      },
    );
    const warnings: string[] = [];
    const results = await recommendJobs([jobA, jobB], profile, {
      llm,
      model: "test-model",
      useAi: true,
      aiLimit: 2,
      onWarning: (message) => warnings.push(message),
    });
    const first = results[0]!;
    expect(first.title).toBe("React Developer");
    expect(first.ai?.score).toBe(4);
    expect(first.bestScore).toBe(80);
    expect(first.method).toBe("ai");
    expect(llm.structuredCalls).toHaveLength(2);
    expect(llm.structuredCalls[0]!.user).toContain("Confirmed skills: JavaScript, Docker");
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    const second = results.find((result) => result.title === "Docker Engineer")!;
    expect(second.method).toBe("deterministic");
    expect(second.deterministic.skillScore).toBe(50);
  });

  it("supports deterministic-only recommendation and min-score filtering", async () => {
    const job = makeJob({
      jdRequirements: "Yêu cầu:\n- JavaScript\n- React",
      jdDescription: null,
      jdBenefits: null,
      description: null,
    });
    const results = await recommendJobs([job], makeProfile(), {
      useAi: false,
      minScore: 50,
    });
    expect(results).toHaveLength(1);
    expect(results[0]!.method).toBe("deterministic");
    expect(results[0]!.bestScore).toBe(50);
    const filtered = await recommendJobs([job], makeProfile(), { useAi: false, minScore: 80 });
    expect(filtered).toHaveLength(0);
  });

  it("validates AI structured response schema and falls back to deterministic", async () => {
    const warnings: string[] = [];
    const llm = new ScriptedLlmClient();
    llm.enqueueStructured({ score: 9, reason: "invalid", matchedSkills: [], missingSkills: [] });
    const results = await recommendJobs([makeJob()], makeProfile(), {
      llm,
      model: "m",
      useAi: true,
      aiLimit: 1,
      onWarning: (message) => warnings.push(message),
    });
    expect(results[0]!.ai).toBeNull();
    expect(results[0]!.method).toBe("deterministic");
    expect(warnings.join(" ")).toMatch(/AI match failed/);
  });

  it("builds structured tool call request for score", async () => {
    const llm = new ScriptedLlmClient();
    llm.enqueueStructured({
      score: 5,
      reason: "Excellent",
      matchedSkills: ["JavaScript"],
      missingSkills: [],
    });
    const results = await recommendJobs([makeJob()], makeProfile(), {
      llm,
      model: "m",
      useAi: true,
      aiLimit: 1,
    });
    expect(results[0]!.ai?.score).toBe(5);
    expect(results[0]!.bestScore).toBe(100);
  });
});

describe("toolCallResponse helper", () => {
  it("builds an OpenAI tool_calls message", () => {
    const response = toolCallResponse([{ name: "report_job_match", args: { score: 5 } }]);
    expect(response.message.tool_calls?.[0]?.function.name).toBe("report_job_match");
  });
});
