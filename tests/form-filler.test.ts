import { describe, expect, it } from "vitest";
import { fillForm } from "../src/engine/form-filler";
import { CancelledError } from "../src/errors";
import { FakeBrowser, ScriptedLlmClient, textResponse, toolCallResponse } from "./helpers";

function finishArgs(overrides: Record<string, unknown> = {}) {
  return {
    status: "ready",
    blocked_by: "none",
    missing: "none",
    summary: "Filled all required fields.",
    submit_selector: "#submit-application",
    submit_frame: [],
    ...overrides,
  };
}

describe("form filler loop", () => {
  it("executes browser tools and returns ready report from finish_form", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(
      toolCallResponse([{ name: "browser_snapshot", args: {} }]),
      toolCallResponse([{ name: "finish_form", args: finishArgs({ submit_frame: ["iframe#apply"] }) }]),
    );
    const traces: string[] = [];
    const report = await fillForm(
      { browser, llm, model: "test-model", trace: (line) => traces.push(line) },
      { brief: "Job brief", guidance: "Site guidance", maxSteps: 10 },
    );
    expect(report.status).toBe("ready");
    expect(report.blockedBy).toBe("none");
    expect(report.submitSelector).toBe("#submit-application");
    expect(report.submitFrame).toEqual(["iframe#apply"]);
    expect(report.steps).toBe(2);
    expect(browser.executed.map((call) => call.name)).toEqual(["browser_snapshot"]);
    expect(llm.chatCalls[0]!.messages[0]!.content).toContain("NEVER click, tick, solve");
    expect(llm.chatCalls[0]!.messages[0]!.content).toContain("Site guidance");
    expect(llm.chatCalls[0]!.tools?.some((tool) => tool.function.name === "finish_form")).toBe(true);
    expect(traces.some((line) => line.startsWith("finish_form"))).toBe(true);
  });

  it("rejects ready without submit selector and asks the model again", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(
      toolCallResponse([{ name: "finish_form", args: finishArgs({ submit_selector: "" }) }]),
      toolCallResponse([{ name: "finish_form", args: finishArgs() }]),
    );
    const report = await fillForm(
      { browser, llm, model: "m" },
      { brief: "brief", guidance: "g", maxSteps: 5 },
    );
    expect(report.status).toBe("ready");
    expect(report.steps).toBe(2);
    const secondRequestMessages = llm.chatCalls[1]!.messages;
    expect(secondRequestMessages.some((message) => message.role === "tool" && /submit_selector/.test(message.content ?? ""))).toBe(true);
  });

  it("rejects a submit selector matching several elements", async () => {
    const browser = new FakeBrowser();
    let countCalls = 0;
    browser.countMatches = async () => (countCalls++ === 0 ? 3 : 1);
    const llm = new ScriptedLlmClient().enqueueChat(
      toolCallResponse([{ name: "finish_form", args: finishArgs({ submit_selector: "button" }) }]),
      toolCallResponse([{ name: "finish_form", args: finishArgs({ submit_selector: "#one-submit" }) }]),
    );
    const report = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 5 });
    expect(report.status).toBe("ready");
    expect(report.submitSelector).toBe("#one-submit");
    expect(
      llm.chatCalls[1]!.messages.some((message) => /matches 3 elements/.test(message.content ?? "")),
    ).toBe(true);
  });

  it("returns blocked report with the model's block reason", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(
      toolCallResponse([
        {
          name: "finish_form",
          args: finishArgs({
            status: "blocked",
            blocked_by: "captcha",
            summary: "A visible CAPTCHA is blocking the form.",
            submit_selector: "",
          }),
        },
      ]),
    );
    const report = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 5 });
    expect(report.status).toBe("blocked");
    expect(report.blockedBy).toBe("captcha");
    expect(report.summary).toContain("CAPTCHA");
  });

  it("normalizes missing_info kind and ignores invalid missing kind", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(
      toolCallResponse([
        {
          name: "finish_form",
          args: finishArgs({
            status: "blocked",
            blocked_by: "missing_info",
            missing: "id_number",
            summary: "Needs national ID",
            submit_selector: "",
          }),
        },
      ]),
      toolCallResponse([
        {
          name: "finish_form",
          args: finishArgs({
            status: "blocked",
            blocked_by: "missing_info",
            missing: "made_up",
            summary: "Needs something",
            submit_selector: "",
          }),
        },
      ]),
    );
    const first = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 5 });
    expect(first.blockedBy).toBe("missing_info");
    expect(first.missing).toBe("id_number");
    const second = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 5 });
    expect(second.missing).toBe("other");
  });

  it("stops after three consecutive answers without tool calls", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(
      textResponse("thinking"),
      textResponse("still thinking"),
      textResponse("done?"),
    );
    const report = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 20 });
    expect(report.status).toBe("blocked");
    expect(report.stuck).toBe(true);
    expect(report.summary).toMatch(/3 times in a row/);
    expect(llm.chatCalls).toHaveLength(3);
  });

  it("detects repeated tool-call cycles and stops", async () => {
    const browser = new FakeBrowser();
    const responses = Array.from({ length: 5 }, () =>
      toolCallResponse([{ name: "browser_snapshot", args: {} }]),
    );
    const llm = new ScriptedLlmClient().enqueueChat(...responses);
    const report = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 50 });
    expect(report.status).toBe("blocked");
    expect(report.stuck).toBe(true);
    expect(report.summary).toMatch(/going round in circles/i);
    expect(llm.chatCalls).toHaveLength(5);
    const warned = llm.chatCalls.some((call) =>
      call.messages.some((message) => message.role === "user" && /same 1 call/.test(message.content ?? "")),
    );
    expect(warned).toBe(true);
  });

  it("enforces maxSteps", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(
      toolCallResponse([{ name: "browser_snapshot", args: {} }]),
      toolCallResponse([{ name: "browser_snapshot", args: {} }]),
      toolCallResponse([{ name: "browser_snapshot", args: {} }]),
    );
    const report = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 2 });
    expect(report.status).toBe("blocked");
    expect(report.stuck).toBe(true);
    expect(report.summary).toMatch(/maximum of 2 steps/);
    expect(llm.chatCalls).toHaveLength(2);
  });

  it("handles invalid JSON arguments and unknown tools without executing them", async () => {
    const browser = new FakeBrowser();
    const badJson = {
      message: {
        role: "assistant" as const,
        content: null,
        tool_calls: [{ id: "c1", type: "function" as const, function: { name: "browser_snapshot", arguments: "{bad" } }],
      },
    };
    const llm = new ScriptedLlmClient().enqueueChat(
      badJson,
      toolCallResponse([{ name: "browser_magic", args: {} }]),
      toolCallResponse([{ name: "finish_form", args: finishArgs() }]),
    );
    const report = await fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 10 });
    expect(report.status).toBe("ready");
    expect(browser.executed).toHaveLength(0);
    expect(llm.chatCalls[1]!.messages.some((message) => /not valid JSON/.test(message.content ?? ""))).toBe(true);
    expect(llm.chatCalls[2]!.messages.some((message) => /Unknown tool/.test(message.content ?? ""))).toBe(true);
  });

  it("throws CancelledError when aborted before starting", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient();
    const controller = new AbortController();
    controller.abort();
    await expect(
      fillForm({ browser, llm, model: "m" }, { brief: "b", guidance: "g", maxSteps: 5, signal: controller.signal }),
    ).rejects.toBeInstanceOf(CancelledError);
    expect(llm.chatCalls).toHaveLength(0);
  });
});
