import { z } from "zod";
import type { BrowserActions, PageState } from "../browser/tools";
import type { LlmClient } from "../matching/llm";
import { VERIFY_SCHEMA, buildVerifySystem } from "./prompts";

export type SubmitVerdict = "submitted" | "rejected" | "next_step" | "unknown";

export type SubmitOutcome = {
  verdict: SubmitVerdict;
  evidence: string;
  finalUrl: string;
  pageTextExcerpt: string;
  screenshotPath: string;
  invalidFields: string;
  /** True when the send control was clicked. */
  clicked: boolean;
  /** True when a submit attempt may have reached the site (record before click). */
  submitAttempted: boolean;
  error?: string;
  nextPage?: PageState;
  checkedAt: string;
};

export type SubmitDeps = {
  browser: BrowserActions;
  llm: LlmClient;
  model: string;
};

export type SubmitInput = {
  submitSelector: string;
  submitFrame?: string[];
  guidance: string;
  summary: string;
  screenshotPath: string;
  /** Called after trial click succeeded, immediately before the real click. Persist submitAttempted here. */
  beforeClick?: () => Promise<void>;
  settleTimeoutMs?: number;
  pollIntervalMs?: number;
};

const VERDICT_ZOD = z.object({
  outcome: z.enum(["submitted", "rejected", "next_step", "unknown"]),
  evidence: z.string().max(2000),
});

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function sameState(left: PageState, right: PageState): boolean {
  return left.url === right.url && left.text === right.text && left.title === right.title;
}

async function settle(
  browser: BrowserActions,
  before: PageState,
  frame: string[] | undefined,
  timeoutMs: number,
  pollMs: number,
): Promise<PageState> {
  const deadline = Date.now() + timeoutMs;
  let last: PageState | null = null;
  let changed = false;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    let state: PageState;
    try {
      state = await browser.pageState(frame);
    } catch {
      continue;
    }
    if (!sameState(state, before)) changed = true;
    if (changed && last && sameState(state, last)) return state;
    last = state;
  }
  return last ?? before;
}

/**
 * Adapted from AIHawk's submit_and_verify: click the submit control once,
 * wait for the page to settle, ask the model for a structured verdict from the
 * page's own words/address, and never mark success from a click alone.
 */
export async function submitAndVerify(deps: SubmitDeps, input: SubmitInput): Promise<SubmitOutcome> {
  const checkedAt = () => new Date().toISOString();
  const frame = input.submitFrame && input.submitFrame.length > 0 ? input.submitFrame : undefined;

  let before: PageState;
  try {
    before = await deps.browser.pageState(frame);
  } catch {
    before = { url: "", title: "", text: "" };
  }

  const trial = await deps.browser.clickTrial(input.submitSelector, frame);
  if (!trial.ok) {
    let invalidFields = "";
    try {
      invalidFields = await deps.browser.invalidFields(frame);
    } catch {
      invalidFields = "";
    }
    return {
      verdict: "unknown",
      evidence: `The send control could not be clicked: ${trial.error ?? "not actionable"}`,
      finalUrl: before.url,
      pageTextExcerpt: before.text.slice(0, 4000),
      screenshotPath: "",
      invalidFields,
      clicked: false,
      submitAttempted: false,
      error: trial.error,
      checkedAt: checkedAt(),
    };
  }

  if (input.beforeClick) await input.beforeClick();
  const click = await deps.browser.click(input.submitSelector, frame);
  const clicked = click.clicked;

  const settleTimeoutMs = input.settleTimeoutMs ?? 20_000;
  const pollMs = input.pollIntervalMs ?? 1000;
  const pageAfter = await settle(deps.browser, before, frame, settleTimeoutMs, pollMs);

  const invalidFields = await deps.browser.invalidFields(frame).catch(() => "");
  let finalUrl = pageAfter.url;
  let screenshotPath = "";
  let finalState = pageAfter;
  try {
    finalState = await deps.browser.pageState(frame);
    finalUrl = finalState.url;
  } catch {
    // keep settled state
  }
  try {
    await deps.browser.screenshot(input.screenshotPath);
    screenshotPath = input.screenshotPath;
  } catch {
    screenshotPath = "";
  }

  let verdict: SubmitVerdict = "unknown";
  let evidence = "";
  try {
    const result = await deps.llm.structured({
      model: deps.model,
      system: buildVerifySystem(input.guidance),
      user: `The page's address: ${finalState.url || finalUrl}\n\n${finalState.text.slice(0, 6000)}`,
      schemaName: "submit_outcome",
      schema: VERIFY_SCHEMA,
      parse: (value) => VERDICT_ZOD.parse(value),
    });
    verdict = result.outcome;
    evidence = result.evidence.trim();
  } catch (error) {
    verdict = "unknown";
    evidence = `the page result could not be verified by the model: ${(error as Error).message}`;
  }

  const changed = !sameState(pageAfter, before);
  let outcome: SubmitVerdict = verdict;
  let outcomeEvidence = evidence;

  if (outcome === "submitted") {
    // Confirmation from the site's words/address requires the page to have
    // changed after the click; an identical page is never proof of receipt.
    if (!changed) {
      outcome = "unknown";
      outcomeEvidence = `${evidence} (the page did not change after clicking, so a confirmation cannot be verified)`.trim();
    }
  } else if (outcome === "rejected") {
    if (invalidFields && !outcomeEvidence.includes(invalidFields)) {
      outcomeEvidence = `${outcomeEvidence} (${invalidFields})`.slice(0, 2000);
    }
  } else if (outcome === "next_step" && !changed) {
    outcome = "unknown";
    outcomeEvidence = `${evidence} (the page did not change to another step)`.trim();
  } else if ((outcome === "unknown" || outcome === "next_step") && !changed && invalidFields) {
    outcome = "rejected";
    outcomeEvidence = `the form refused it: ${invalidFields}`;
  }

  const excerpt = finalState.text.slice(0, 4000);
  return {
    verdict: outcome,
    evidence: outcomeEvidence || (clicked ? "No confirmation text was detected." : "The click did not complete."),
    finalUrl: finalUrl || finalState.url,
    pageTextExcerpt: excerpt,
    screenshotPath,
    invalidFields,
    clicked,
    submitAttempted: true,
    ...(click.error ? { error: click.error } : {}),
    ...(outcome === "next_step" ? { nextPage: finalState } : {}),
    checkedAt: checkedAt(),
  };
}
