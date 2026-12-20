import path from "node:path";
import type { BrowserActions } from "../browser/tools";
import { CancelledError } from "../errors";
import type { LlmClient } from "../matching/llm";
import {
  adapterForJob,
  detectChallengePage,
  ensureAtsEntryUrl,
  guidanceFor,
  initialNavigateUrl,
  isLoginUrl,
} from "../adapters/registry";
import { atsPluginForUrl } from "../adapters/ats";
import type { PlatformAdapter } from "../adapters/types";
import type { CandidateProfile, ConfirmationProof, CvAttachment, JobPosting } from "../types";
import { fillForm, type FinishReport } from "./form-filler";
import { buildBrief } from "./prompts";
import { submitAndVerify, type SubmitOutcome } from "./submit";

export type ApplyStatus = "applied" | "failed" | "requires_action";

export type ApplyResult = {
  status: ApplyStatus;
  reason: string;
  summary: string;
  steps: number;
  submitAttempted: boolean;
  platform: string;
  applyUrl: string;
  confirmation?: ConfirmationProof;
  screenshotPath?: string;
};

export type ApplyDeps = {
  browser: BrowserActions;
  llm: LlmClient;
  model: string;
};

export type ApplyInput = {
  job: JobPosting;
  adapter?: PlatformAdapter;
  profile: CandidateProfile;
  cv: CvAttachment;
  answersText: string;
  maxSteps: number;
  dryRun: boolean;
  autoSubmit: boolean;
  confirmSubmit: (report: FinishReport) => Promise<boolean>;
  /** Called immediately before the real submit click (record submit rate limit + attempt). */
  beforeSubmit?: () => Promise<void>;
  screenshotDir: string;
  trace?: (line: string) => void;
  signal?: AbortSignal;
  /** Override submit page settle timing (tests or slow sites). */
  settleTimeoutMs?: number;
  pollIntervalMs?: number;
};

const MAX_SUBMIT_ROUNDS = 3;

function safeRef(ref: string): string {
  return ref.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 120) || "job";
}

function stateKey(state: { url: string; text: string }): string {
  return `${state.url}\n${state.text.slice(0, 600)}`;
}

/**
 * Orchestrates one application: preflight gates (login/challenge are never
 * bypassed), LLM form filling, optional dry-run, user confirmation gate,
 * single submit + verification, validation/next-step retries, and honest
 * result mapping.
 */
export async function applyJob(deps: ApplyDeps, input: ApplyInput): Promise<ApplyResult> {
  const adapter = input.adapter ?? adapterForJob(input.job);
  const base = {
    steps: 0,
    submitAttempted: false,
    platform: adapter.id,
    applyUrl: input.job.url,
  };

  if (adapter.manualOnly) {
    return {
      ...base,
      status: "requires_action",
      reason: "manual_only",
      summary: `${adapter.label} has no public application form. Open it manually with "job-agent open <jobRef>" and follow the posting's instructions.`,
    };
  }

  const startUrl = initialNavigateUrl(input.job);
  let navigation;
  try {
    navigation = await deps.browser.navigate(startUrl);
  } catch (error) {
    return {
      ...base,
      status: "failed",
      reason: "navigation_failed",
      applyUrl: startUrl,
      summary: `Could not open ${startUrl}: ${(error as Error).message}`,
    };
  }
  let preview = await deps.browser.preview();
  let currentUrl = preview.url || navigation.url || startUrl;

  const atsEntry = ensureAtsEntryUrl(currentUrl);
  if (atsEntry.url !== currentUrl) {
    try {
      await deps.browser.navigate(atsEntry.url);
      preview = await deps.browser.preview();
      currentUrl = preview.url || atsEntry.url;
    } catch {
      // Keep the page we reached; the model can click Apply itself.
    }
  }

  const atsPlugin = atsPluginForUrl(currentUrl);
  const platform = atsPlugin ? `${adapter.id}:${atsPlugin.name}` : adapter.id;
  const effectiveUrl = currentUrl;
  const withUrl = { ...base, platform, applyUrl: effectiveUrl };

  const challenge = detectChallengePage(preview);
  if (challenge) {
    return {
      ...withUrl,
      status: "requires_action",
      reason: "captcha",
      summary: `Anti-bot/verification page detected (${challenge}) at ${effectiveUrl}. The tool does not bypass CAPTCHA or human verification; handle it manually with "job-agent open <jobRef>" in the same browser profile, then retry.`,
    };
  }

  if (isLoginUrl(effectiveUrl, adapter) || (await deps.browser.hasPasswordField())) {
    return {
      ...withUrl,
      status: "requires_action",
      reason: "login",
      summary: `Login required at ${effectiveUrl}. Run "job-agent login ${adapter.id}" (or "job-agent open <jobRef>" for a company/ATS portal) to sign in manually in the same browser profile, then retry.`,
    };
  }

  const guidance = guidanceFor({ adapter, finalUrl: effectiveUrl, atsPlugin });
  const reachedStates = new Set<string>([stateKey(preview)]);
  let totalSteps = 0;
  let validationRetried = false;
  let note = "";
  let lastConfirmation: ConfirmationProof | undefined;
  let lastSubmitAttempted = false;

  const toConfirmation = (
    outcome: SubmitOutcome,
    verdict = outcome.verdict,
  ): ConfirmationProof => ({
    verdict,
    evidence: outcome.evidence.slice(0, 2000),
    finalUrl: outcome.finalUrl || effectiveUrl,
    screenshotPath: outcome.screenshotPath,
    pageTextExcerpt: outcome.pageTextExcerpt.slice(0, 4000),
    checkedAt: outcome.checkedAt,
  });

  const mapBlocked = (report: FinishReport): ApplyResult => {
    const summary = report.summary.slice(0, 3000);
    if (report.blockedBy === "closed") {
      return { ...withUrl, steps: totalSteps, status: "failed", reason: "closed", summary };
    }
    if (report.blockedBy === "broken_page") {
      return { ...withUrl, steps: totalSteps, status: "failed", reason: "broken_page", summary };
    }
    if (report.blockedBy === "login") {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "login",
        summary: `${summary} Run "job-agent login ${adapter.id}" (or "job-agent open <jobRef>" for an ATS portal) to sign in manually in the same browser profile, then retry.`,
      };
    }
    if (report.blockedBy === "captcha") {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "captcha",
        summary: `${summary} CAPTCHA/verification challenges are never solved or bypassed by the tool. Complete it manually if the site allows, then retry.`,
      };
    }
    if (report.blockedBy === "missing_info") {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "missing_info",
        summary: `${summary}${report.missing ? ` (missing kind: ${report.missing})` : ""} Add the answer with "job-agent answers set <key> <value>" or complete the field manually.`,
      };
    }
    if (report.stuck) {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "stuck",
        summary: `${summary} Open the page with "job-agent open <jobRef>" to inspect or finish it manually, then retry.`,
      };
    }
    return { ...withUrl, steps: totalSteps, status: "failed", reason: "blocked", summary };
  };

  for (let round = 0; round < MAX_SUBMIT_ROUNDS; round += 1) {
    if (input.signal?.aborted) {
      throw new CancelledError();
    }
    const remainingSteps = input.maxSteps - totalSteps;
    if (remainingSteps <= 0) {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "stuck",
        summary: `Reached the maximum of ${input.maxSteps} form steps. Open the job manually with "job-agent open <jobRef>" to inspect.`,
      };
    }

    const brief = buildBrief({
      job: input.job,
      formUrl: effectiveUrl,
      cvPath: input.cv.path,
      cvText: input.profile.cvText,
      answersText: input.answersText,
      note,
    });
    const report = await fillForm(
      { browser: deps.browser, llm: deps.llm, model: deps.model, trace: input.trace },
      { brief, guidance, maxSteps: remainingSteps, signal: input.signal },
    );
    totalSteps += report.steps;

    if (report.status === "blocked") {
      return mapBlocked(report);
    }
    if (!report.submitSelector) {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "missing_submit_selector",
        summary: `${report.summary} The model did not identify a final submit control.`,
      };
    }

    if (input.dryRun) {
      const dryPath = path.join(input.screenshotDir, `${safeRef(input.job.id)}-dryrun-${Date.now()}.png`);
      let screenshotPath: string | undefined;
      try {
        await deps.browser.screenshot(dryPath);
        screenshotPath = dryPath;
      } catch {
        screenshotPath = undefined;
      }
      return {
        ...withUrl,
        steps: totalSteps,
        status: "requires_action",
        reason: "dry_run",
        summary: `Dry run: form filled and send control ${report.submitSelector} identified; nothing was sent.\n${report.summary}`,
        ...(screenshotPath ? { screenshotPath } : {}),
      };
    }

    if (round === 0 && !input.autoSubmit) {
      const approved = await input.confirmSubmit(report);
      if (!approved) {
        return {
          ...withUrl,
          steps: totalSteps,
          status: "requires_action",
          reason: "submit_declined",
          summary: `Form filled but submission was not confirmed; nothing was sent.\n${report.summary}`,
        };
      }
    }

    const screenshotPath = path.join(input.screenshotDir, `${safeRef(input.job.id)}-${Date.now()}.png`);
    const outcome = await submitAndVerify(
      { browser: deps.browser, llm: deps.llm, model: deps.model },
      {
        submitSelector: report.submitSelector,
        submitFrame: report.submitFrame,
        guidance,
        summary: report.summary,
        screenshotPath,
        beforeClick: input.beforeSubmit,
        ...(input.settleTimeoutMs !== undefined ? { settleTimeoutMs: input.settleTimeoutMs } : {}),
        ...(input.pollIntervalMs !== undefined ? { pollIntervalMs: input.pollIntervalMs } : {}),
      },
    );

    if (outcome.submitAttempted) lastSubmitAttempted = true;
    lastConfirmation = toConfirmation(outcome);

    if (!outcome.submitAttempted && !outcome.clicked) {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "failed",
        reason: "send_control_not_actionable",
        summary: `The send control could not be clicked, so nothing was sent: ${outcome.evidence}`,
      };
    }

    if (outcome.verdict === "submitted") {
      return {
        ...withUrl,
        steps: totalSteps,
        status: "applied",
        submitAttempted: true,
        reason: "submitted",
        summary: `Applied and confirmed by the site: ${outcome.evidence}`,
        confirmation: lastConfirmation,
        ...(outcome.screenshotPath ? { screenshotPath: outcome.screenshotPath } : {}),
      };
    }

    if (outcome.verdict === "rejected") {
      if (outcome.invalidFields && !validationRetried) {
        validationRetried = true;
        note = `You filled this form and clicked send, but the page's own validation refused it: ${outcome.invalidFields}. Fix those fields, then call finish_form again. A field that asks for an identifying number, code or street address, a third person's details, or a qualification/licence/clearance/past employer the CV and answers do not give ends the form as blocked missing_info.`;
        continue;
      }
      return {
        ...withUrl,
        steps: totalSteps,
        status: "failed",
        submitAttempted: outcome.submitAttempted,
        reason: "refused_by_form",
        summary: `The form refused the application: ${outcome.evidence}`,
        confirmation: lastConfirmation,
        ...(outcome.screenshotPath ? { screenshotPath: outcome.screenshotPath } : {}),
      };
    }

    if (outcome.verdict === "next_step" && outcome.nextPage) {
      const key = stateKey(outcome.nextPage);
      if (reachedStates.has(key) || round >= MAX_SUBMIT_ROUNDS - 1) {
        return {
          ...withUrl,
          steps: totalSteps,
          status: "requires_action",
          submitAttempted: true,
          reason: "unconfirmed_after_submit",
          summary: `Clicked; the page moved to another step (${outcome.evidence}) but the application was not confirmed complete. Check the site before resubmitting.`,
          confirmation: lastConfirmation,
          ...(outcome.screenshotPath ? { screenshotPath: outcome.screenshotPath } : {}),
        };
      }
      reachedStates.add(key);
      note = "The application moved on to its next step: fill it, then call finish_form with that step's submit control.";
      continue;
    }

    return {
      ...withUrl,
      steps: totalSteps,
      status: "requires_action",
      submitAttempted: lastSubmitAttempted || outcome.submitAttempted,
      reason: "unconfirmed_after_submit",
      summary: `Clicked submit, but the page did not confirm the application was received: ${outcome.evidence}. Do not resubmit without checking the site.`,
      confirmation: lastConfirmation ?? toConfirmation(outcome, "unknown"),
      ...(outcome.screenshotPath ? { screenshotPath: outcome.screenshotPath } : {}),
    };
  }

  return {
    ...withUrl,
    steps: totalSteps,
    status: "requires_action",
    submitAttempted: lastSubmitAttempted,
    reason: "unconfirmed_after_submit",
    summary: "Reached the maximum number of form steps without a confirmed submission. Check the site manually.",
    ...(lastConfirmation ? { confirmation: lastConfirmation } : {}),
  };
}
