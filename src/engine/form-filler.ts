import crypto from "node:crypto";
import { CancelledError } from "../errors";
import type { BrowserActions } from "../browser/tools";
import type { ChatMessage, LlmClient, ToolCall } from "../matching/llm";
import { BLOCKED_BY, FINISH_TOOL, MISSING_KINDS, buildFillerSystem } from "./prompts";

export type FinishStatus = "ready" | "blocked";

export type FinishReport = {
  status: FinishStatus;
  blockedBy: (typeof BLOCKED_BY)[number];
  missing?: string;
  summary: string;
  submitSelector?: string;
  submitFrame?: string[];
  steps: number;
  stuck?: boolean;
};

export type FillFormDeps = {
  browser: BrowserActions;
  llm: LlmClient;
  model: string;
  trace?: (line: string) => void;
};

export type FillFormInput = {
  brief: string;
  guidance: string;
  maxSteps: number;
  signal?: AbortSignal;
};

const IDLE_STOP = 3;
const LOOP_CYCLE = 5;
const LOOP_WARN = 3;
const LOOP_STOP = 5;
const MAX_TOOL_OUTPUT = 8000;
const RECENT_WHOLE_RESULTS = 8;

type WatchCall = { mark: string; line: string };

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n...[truncated]`;
}

function normalizeBlockedBy(value: unknown, status: FinishStatus): (typeof BLOCKED_BY)[number] {
  if (status === "ready") return "none";
  if (typeof value === "string" && (BLOCKED_BY as readonly string[]).includes(value) && value !== "none") {
    return value as (typeof BLOCKED_BY)[number];
  }
  return "other";
}

function normalizeMissing(blockedBy: string, value: unknown): string | undefined {
  if (blockedBy !== "missing_info") return undefined;
  if (typeof value === "string" && (MISSING_KINDS as readonly string[]).includes(value) && value !== "none") {
    return value;
  }
  return "other";
}

function repeatedCycle(marks: string[], times: number): number {
  for (let cycle = 1; cycle <= LOOP_CYCLE; cycle += 1) {
    const span = cycle * times;
    if (marks.length < span) continue;
    let same = true;
    for (let offset = 0; offset < span; offset += 1) {
      if (marks[marks.length - span + offset] !== marks[marks.length - span + (offset % cycle)]) {
        same = false;
        break;
      }
    }
    if (same) return cycle;
  }
  return 0;
}

function trimLargeToolOutputs(messages: ChatMessage[]): void {
  const toolIndexes: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === "tool") toolIndexes.push(index);
  });
  const cutoff = toolIndexes.length - RECENT_WHOLE_RESULTS;
  if (cutoff <= 0) return;
  for (const index of toolIndexes.slice(0, cutoff)) {
    const message = messages[index]!;
    if ((message.content?.length ?? 0) > 3000) {
      message.content = `${message.content!.slice(0, 500)}\n[Earlier tool result truncated to keep the conversation short. Read the page again if needed.]`;
    }
  }
}

function parseArguments(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * LLM tool-calling loop adapted from AIHawk's fill_form: the model fills the
 * form with browser tools and ends with finish_form. Never clicks the final
 * submit control and never solves CAPTCHA/MFA/login.
 */
export async function fillForm(deps: FillFormDeps, input: FillFormInput): Promise<FinishReport> {
  const maxSteps = Math.max(1, Math.floor(input.maxSteps));
  const browserTools = deps.browser.definitions();
  const tools = [...browserTools, FINISH_TOOL];
  const knownTools = new Set(browserTools.map((tool) => tool.function.name));
  const messages: ChatMessage[] = [
    { role: "system", content: buildFillerSystem(input.guidance) },
    { role: "user", content: input.brief },
  ];
  const calls: WatchCall[] = [];
  let steps = 0;
  let idle = 0;
  let warned = false;

  const blocked = (
    summary: string,
    blockedBy: (typeof BLOCKED_BY)[number],
    extra: { stuck?: boolean; missing?: string } = {},
  ): FinishReport => ({
    status: "blocked",
    blockedBy,
    summary,
    steps,
    ...(extra.stuck ? { stuck: true } : {}),
    ...(extra.missing ? { missing: extra.missing } : {}),
  });

  while (true) {
    if (input.signal?.aborted) throw new CancelledError();
    if (steps >= maxSteps) {
      return blocked(`Reached the maximum of ${maxSteps} steps without finishing the form.`, "other", { stuck: true });
    }

    const response = await deps.llm.chat({
      model: deps.model,
      messages,
      tools,
      toolChoice: "auto",
      temperature: 0,
      signal: input.signal,
    });
    if (input.signal?.aborted) throw new CancelledError();
    const assistant = response.message;
    messages.push({
      role: "assistant",
      content: assistant.content ?? null,
      ...(assistant.tool_calls && assistant.tool_calls.length > 0 ? { tool_calls: assistant.tool_calls } : {}),
    });

    if (!assistant.tool_calls || assistant.tool_calls.length === 0) {
      idle += 1;
      if (idle >= IDLE_STOP) {
        return blocked(`The model answered ${IDLE_STOP} times in a row without using the tools.`, "other", { stuck: true });
      }
      messages.push({ role: "user", content: "Use the browser tools, and finish with finish_form." });
      continue;
    }

    idle = 0;
    steps += 1;

    for (const call of assistant.tool_calls as ToolCall[]) {
      if (input.signal?.aborted) throw new CancelledError();
      const name = call.function.name;
      const args = parseArguments(call.function.arguments ?? "");
      if (!args) {
        messages.push({ role: "tool", tool_call_id: call.id, content: "Those arguments are not valid JSON." });
        continue;
      }

      if (name === FINISH_TOOL.function.name) {
        const rawStatus = args.status === "ready" ? "ready" : "blocked";
        const blockedBy = normalizeBlockedBy(args.blocked_by, rawStatus);
        const summary = String(args.summary ?? "").slice(0, 4000);
        const submitSelector = typeof args.submit_selector === "string" ? args.submit_selector.trim() : "";
        const submitFrame = Array.isArray(args.submit_frame)
          ? args.submit_frame.filter((part): part is string => typeof part === "string" && part.trim().length > 0)
          : [];
        if (rawStatus === "ready" && !submitSelector) {
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content:
              "Status ready needs submit_selector: name the CSS selector of the final send control, or report blocked with the reason.",
          });
          continue;
        }
        if (rawStatus === "ready") {
          const count = await deps.browser.countMatches(submitSelector, submitFrame.length > 0 ? submitFrame : undefined);
          if (count > 1) {
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content: `${submitSelector} matches ${count} elements on this page, and a click sends only the first. Name the one control that sends the form, then call finish_form again.`,
            });
            calls.push({
              mark: crypto.createHash("sha256").update(JSON.stringify([name, args, count])).digest("hex"),
              line: `${name} -> duplicate selector (${count})`,
            });
            continue;
          }
        }
        deps.trace?.(`finish_form: ${JSON.stringify({ status: rawStatus, blockedBy, summary: summary.slice(0, 160) })}`);
        return {
          status: rawStatus,
          blockedBy,
          ...(normalizeMissing(blockedBy, args.missing) ? { missing: normalizeMissing(blockedBy, args.missing) } : {}),
          summary,
          ...(submitSelector ? { submitSelector } : {}),
          ...(submitFrame.length > 0 ? { submitFrame } : {}),
          steps,
        };
      }

      if (!knownTools.has(name)) {
        messages.push({ role: "tool", tool_call_id: call.id, content: `Unknown tool: ${name}. Use the provided browser tools or finish_form.` });
        continue;
      }

      const result = await deps.browser.execute(name, args);
      const output = truncate(result.text || (result.isError ? "Error" : "Done."), MAX_TOOL_OUTPUT);
      messages.push({ role: "tool", tool_call_id: call.id, content: output });
      const mark = crypto
        .createHash("sha256")
        .update(JSON.stringify([name, args, result.text]))
        .digest("hex");
      const line = `${name} ${JSON.stringify(args).slice(0, 200)} -> ${result.text.split(/\s+/).join(" ").slice(0, 200)}`;
      calls.push({ mark, line });
    }

    const marks = calls.map((call) => call.mark);
    const stopCycle = repeatedCycle(marks, LOOP_STOP);
    if (stopCycle > 0) {
      const names = calls
        .slice(-stopCycle)
        .map((call) => call.line.split(" ")[0])
        .join(", ");
      return blocked(
        `Stopped going round in circles: ${names}, the same ${stopCycle} call(s) ${LOOP_STOP} times in a row with the same results.`,
        "other",
        { stuck: true },
      );
    }
    const warnCycle = repeatedCycle(marks, LOOP_WARN);
    if (warnCycle > 0 && !warned) {
      messages.push({
        role: "user",
        content: `Your last ${warnCycle * LOOP_WARN} calls are the same ${warnCycle} call(s) ${LOOP_WARN} times with the same results: nothing on the page changes. Do something else or call finish_form.`,
      });
      warned = true;
    } else if (warnCycle === 0) {
      warned = false;
    }
    trimLargeToolOutputs(messages);
  }
}
