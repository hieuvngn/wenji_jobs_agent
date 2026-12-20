import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyJob } from "../src/engine/apply";
import { adapterForJob } from "../src/adapters/registry";
import { makeCv, makeJob, makeProfile, makeTempDir, FakeBrowser, ScriptedLlmClient, textResponse, toolCallResponse } from "./helpers";

function finish(overrides: Record<string, unknown> = {}) {
  return toolCallResponse([
    {
      name: "finish_form",
      args: {
        status: "ready",
        blocked_by: "none",
        missing: "none",
        summary: "Filled all required fields.",
        submit_selector: "#submit-application",
        submit_frame: [],
        ...overrides,
      },
    },
  ]);
}

function blocked(blockedBy: string, extra: Record<string, unknown> = {}) {
  return toolCallResponse([
    {
      name: "finish_form",
      args: {
        status: "blocked",
        blocked_by: blockedBy,
        missing: "none",
        summary: `Blocked by ${blockedBy}`,
        submit_selector: "",
        submit_frame: [],
        ...extra,
      },
    },
  ]);
}

function baseInput(overrides: Record<string, unknown> = {}) {
  const dir = makeTempDir();
  return {
    job: makeJob(),
    profile: makeProfile(),
    cv: makeCv(dir),
    answersText: "full_name: Nguyễn Văn A\nemail: candidate@example.com",
    maxSteps: 20,
    dryRun: false,
    autoSubmit: true,
    confirmSubmit: async () => true,
    screenshotDir: path.join(dir, "proofs"),
    settleTimeoutMs: 40,
    pollIntervalMs: 10,
    ...overrides,
  };
}

describe("apply orchestrator", () => {
  it("fills, confirms, clicks once and records Applied only with site confirmation", async () => {
    const input = baseInput({ autoSubmit: false });
    const browser = new FakeBrowser();
    browser.afterClickState = {
      url: "https://careerviet.vn/vi/jobseekers/jobs/thanks",
      title: "Cảm ơn",
      text: "Cảm ơn bạn đã ứng tuyển. Hồ sơ đã được gửi thành công.",
    };
    const llm = new ScriptedLlmClient().enqueueChat(finish()).enqueueStructured({
      outcome: "submitted",
      evidence: "Trang xác nhận: Cảm ơn bạn đã ứng tuyển",
    });
    const confirmations: Array<{ selector?: string }> = [];
    let beforeSubmitCalls = 0;
    const result = await applyJob(
      { browser, llm, model: "m" },
      {
        ...input,
        confirmSubmit: async (report) => {
          confirmations.push({ selector: report.submitSelector });
          return true;
        },
        beforeSubmit: async () => {
          beforeSubmitCalls += 1;
        },
      },
    );
    expect(result.status).toBe("applied");
    expect(result.reason).toBe("submitted");
    expect(result.submitAttempted).toBe(true);
    expect(result.confirmation?.verdict).toBe("submitted");
    expect(result.confirmation?.evidence).toContain("Cảm ơn");
    expect(result.confirmation?.screenshotPath).toMatch(/\.png$/);
    expect(result.applyUrl).toBe("https://careerviet.vn/vi/jobseekers/jobs/apply?job_id=35C8C1AE");
    expect(confirmations).toEqual([{ selector: "#submit-application" }]);
    expect(beforeSubmitCalls).toBe(1);
    expect(browser.clickedSelectors).toEqual(["#submit-application"]);
    expect(browser.screenshots).toHaveLength(1);
    expect(llm.chatCalls[0]!.messages[1]!.content).toContain("The CV file to upload");
    expect(llm.chatCalls[0]!.messages[0]!.content).toContain("NỘP HỒ SƠ");
  });

  it("does not click when the user declines confirmation", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(finish());
    let beforeSubmitCalls = 0;
    const result = await applyJob(
      { browser, llm, model: "m" },
      {
        ...baseInput({ autoSubmit: false }),
        confirmSubmit: async () => false,
        beforeSubmit: async () => {
          beforeSubmitCalls += 1;
        },
      },
    );
    expect(result.status).toBe("requires_action");
    expect(result.reason).toBe("submit_declined");
    expect(result.submitAttempted).toBe(false);
    expect(browser.clickedSelectors).toEqual([]);
    expect(beforeSubmitCalls).toBe(0);
    expect(llm.structuredCalls).toHaveLength(0);
  });

  it("dry-run fills the form but never clicks or asks to submit", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient().enqueueChat(finish());
    let confirmCalls = 0;
    const result = await applyJob(
      { browser, llm, model: "m" },
      {
        ...baseInput({ dryRun: true, autoSubmit: false }),
        confirmSubmit: async () => {
          confirmCalls += 1;
          return true;
        },
      },
    );
    expect(result.status).toBe("requires_action");
    expect(result.reason).toBe("dry_run");
    expect(result.submitAttempted).toBe(false);
    expect(confirmCalls).toBe(0);
    expect(browser.clickedSelectors).toEqual([]);
    expect(browser.screenshots).toHaveLength(1);
    expect(result.screenshotPath).toMatch(/dryrun/);
    expect(result.summary).toContain("nothing was sent");
  });

  it("maps blocked CAPTCHA/login/missing_info to Requires Action and never bypasses", async () => {
    const captchaBrowser = new FakeBrowser();
    const captcha = await applyJob(
      { browser: captchaBrowser, llm: new ScriptedLlmClient().enqueueChat(blocked("captcha")), model: "m" },
      baseInput(),
    );
    expect(captcha.status).toBe("requires_action");
    expect(captcha.reason).toBe("captcha");
    expect(captcha.summary).toMatch(/never solved or bypassed/i);
    expect(captchaBrowser.clickedSelectors).toEqual([]);

    const login = await applyJob(
      { browser: new FakeBrowser(), llm: new ScriptedLlmClient().enqueueChat(blocked("login")), model: "m" },
      baseInput(),
    );
    expect(login.status).toBe("requires_action");
    expect(login.reason).toBe("login");
    expect(login.summary).toContain("job-agent login careerviet");

    const missing = await applyJob(
      {
        browser: new FakeBrowser(),
        llm: new ScriptedLlmClient().enqueueChat(blocked("missing_info", { missing: "id_number" })),
        model: "m",
      },
      baseInput(),
    );
    expect(missing.status).toBe("requires_action");
    expect(missing.reason).toBe("missing_info");
    expect(missing.summary).toContain("id_number");
    expect(missing.summary).toContain("answers set");
  });

  it("maps closed posting to Failed and stuck/idle to Requires Action", async () => {
    const closed = await applyJob(
      { browser: new FakeBrowser(), llm: new ScriptedLlmClient().enqueueChat(blocked("closed")), model: "m" },
      baseInput(),
    );
    expect(closed.status).toBe("failed");
    expect(closed.reason).toBe("closed");

    const stuck = await applyJob(
      {
        browser: new FakeBrowser(),
        llm: new ScriptedLlmClient().enqueueChat(textResponse("a"), textResponse("b"), textResponse("c")),
        model: "m",
      },
      baseInput(),
    );
    expect(stuck.status).toBe("requires_action");
    expect(stuck.reason).toBe("stuck");
    expect(stuck.steps).toBe(0);
  });

  it("retries once after validation rejection without asking confirmation twice", async () => {
    const browser = new FakeBrowser();
    browser.invalid = "Email (Please fill out this field)";
    browser.afterClickQueue = [
      {
        url: "https://careerviet.vn/thank-you",
        title: "Done",
        text: "Cảm ơn bạn đã ứng tuyển",
      },
      {
        url: "https://careerviet.vn/thank-you",
        title: "Done",
        text: "Đơn ứng tuyển đã được gửi thành công. Cảm ơn bạn.",
      },
    ];
    const llm = new ScriptedLlmClient()
      .enqueueChat(finish())
      .enqueueChat(finish())
      .enqueueStructured({ outcome: "rejected", evidence: "Email is required" })
      .enqueueStructured({ outcome: "submitted", evidence: "Cảm ơn bạn đã ứng tuyển" });
    let confirmCalls = 0;
    let beforeSubmitCalls = 0;
    const result = await applyJob(
      { browser, llm, model: "m" },
      {
        ...baseInput({ autoSubmit: false }),
        confirmSubmit: async () => {
          confirmCalls += 1;
          return true;
        },
        beforeSubmit: async () => {
          beforeSubmitCalls += 1;
        },
      },
    );
    expect(result.status).toBe("applied");
    expect(confirmCalls).toBe(1);
    expect(beforeSubmitCalls).toBe(2);
    expect(browser.clickedSelectors).toHaveLength(2);
    const secondFillBrief = llm.chatCalls[1]!.messages[1]!.content ?? "";
    expect(secondFillBrief).toContain("validation refused it");
    expect(secondFillBrief).toContain("Email (Please fill out this field)");
  });

  it("continues to a next step and confirms on the later submission", async () => {
    const browser = new FakeBrowser();
    browser.afterClickQueue = [
      { url: "https://careerviet.vn/apply/step2", title: "Step 2", text: "More questions" },
      { url: "https://careerviet.vn/thanks", title: "Thanks", text: "Application received" },
    ];
    const llm = new ScriptedLlmClient()
      .enqueueChat(finish({ submit_selector: "#next-step" }))
      .enqueueChat(finish({ submit_selector: "#final-submit" }))
      .enqueueStructured({ outcome: "next_step", evidence: "Step 2 shown" })
      .enqueueStructured({ outcome: "submitted", evidence: "Application received" });
    let confirmCalls = 0;
    let beforeSubmitCalls = 0;
    const result = await applyJob(
      { browser, llm, model: "m" },
      {
        ...baseInput({ autoSubmit: false }),
        confirmSubmit: async () => {
          confirmCalls += 1;
          return true;
        },
        beforeSubmit: async () => {
          beforeSubmitCalls += 1;
        },
      },
    );
    expect(result.status).toBe("applied");
    expect(confirmCalls).toBe(1);
    expect(beforeSubmitCalls).toBe(2);
    expect(browser.clickedSelectors).toEqual(["#next-step", "#final-submit"]);
    expect(llm.chatCalls[1]!.messages[1]!.content).toContain("moved on to its next step");
  });

  it("stops with Requires Action when next-step pages loop back to an already reached page", async () => {
    const step2 = { url: "https://careerviet.vn/apply/step2", title: "Step 2", text: "More questions" };
    const step3 = { url: "https://careerviet.vn/apply/step3", title: "Step 3", text: "Even more questions" };
    const browser = new FakeBrowser();
    browser.afterClickQueue = [step2, step3, step2];
    const llm = new ScriptedLlmClient()
      .enqueueChat(finish())
      .enqueueChat(finish())
      .enqueueChat(finish())
      .enqueueStructured({ outcome: "next_step", evidence: "Step 2" })
      .enqueueStructured({ outcome: "next_step", evidence: "Step 3" })
      .enqueueStructured({ outcome: "next_step", evidence: "Back to step 2" });
    const result = await applyJob({ browser, llm, model: "m" }, baseInput());
    expect(result.status).toBe("requires_action");
    expect(result.reason).toBe("unconfirmed_after_submit");
    expect(result.confirmation?.verdict).toBe("next_step");
    expect(result.submitAttempted).toBe(true);
  });

  it("never marks Applied on unknown outcome after click", async () => {
    const browser = new FakeBrowser();
    browser.afterClickState = {
      url: "https://careerviet.vn/apply",
      title: "Apply",
      text: "Submitting, please wait...",
    };
    const llm = new ScriptedLlmClient().enqueueChat(finish()).enqueueStructured({
      outcome: "unknown",
      evidence: "Page says Submitting...",
    });
    let beforeSubmitCalls = 0;
    const result = await applyJob(
      { browser, llm, model: "m" },
      {
        ...baseInput(),
        beforeSubmit: async () => {
          beforeSubmitCalls += 1;
        },
      },
    );
    expect(result.status).toBe("requires_action");
    expect(result.reason).toBe("unconfirmed_after_submit");
    expect(result.submitAttempted).toBe(true);
    expect(result.confirmation?.verdict).toBe("unknown");
    expect(result.summary).toMatch(/Do not resubmit/i);
    expect(beforeSubmitCalls).toBe(1);
  });

  it("preflight stops at anti-bot challenge pages and login walls without calling the LLM", async () => {
    const applyUrl = "https://careerviet.vn/vi/jobseekers/jobs/apply?job_id=35C8C1AE";
    const challengeBrowser = new FakeBrowser({
      states: {
        [applyUrl]: {
          url: applyUrl,
          title: "Chờ một chút...",
          text: "Thực hiện xác minh bảo mật. Trang web này sử dụng dịch vụ bảo mật...",
        },
      },
    });
    const challengeLlm = new ScriptedLlmClient();
    const challenge = await applyJob({ browser: challengeBrowser, llm: challengeLlm, model: "m" }, baseInput());
    expect(challenge.status).toBe("requires_action");
    expect(challenge.reason).toBe("captcha");
    expect(challengeLlm.chatCalls).toHaveLength(0);

    const itviecJob = makeJob({
      source: "itviec",
      externalId: "abc-123",
      url: "https://itviec.com/it-jobs/abc-123",
      listingId: "99999999-9999-4999-8999-999999999999",
    });
    const loginUrl = "https://itviec.com/sign_in?applying=true&job=abc-123";
    const loginBrowser = new FakeBrowser({
      states: {
        [itviecJob.url]: { url: loginUrl, title: "Sign In", text: "Sign in with Google" },
      },
    });
    const loginLlm = new ScriptedLlmClient();
    const login = await applyJob(
      { browser: loginBrowser, llm: loginLlm, model: "m" },
      baseInput({ job: itviecJob, adapter: adapterForJob(itviecJob) }),
    );
    expect(login.status).toBe("requires_action");
    expect(login.reason).toBe("login");
    expect(login.summary).toContain("job-agent login itviec");
    expect(loginLlm.chatCalls).toHaveLength(0);

    const passwordBrowser = new FakeBrowser();
    passwordBrowser.passwordField = true;
    const passwordLlm = new ScriptedLlmClient();
    const password = await applyJob({ browser: passwordBrowser, llm: passwordLlm, model: "m" }, baseInput());
    expect(password.status).toBe("requires_action");
    expect(password.reason).toBe("login");
    expect(passwordLlm.chatCalls).toHaveLength(0);
  });

  it("handles manual-only platforms and navigation failures", async () => {
    const yboxJob = makeJob({
      source: "ybox",
      listingId: "88888888-8888-4888-8888-888888888888",
      url: "https://ybox.vn/tuyen-dung/example-job",
    });
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient();
    const manual = await applyJob(
      { browser, llm, model: "m" },
      baseInput({ job: yboxJob, adapter: adapterForJob(yboxJob) }),
    );
    expect(manual.status).toBe("requires_action");
    expect(manual.reason).toBe("manual_only");
    expect(browser.navigations).toEqual([]);

    const failing = new FakeBrowser();
    failing.navigate = async () => {
      throw new Error("net::ERR_CONNECTION_RESET");
    };
    const failed = await applyJob({ browser: failing, llm: new ScriptedLlmClient(), model: "m" }, baseInput());
    expect(failed.status).toBe("failed");
    expect(failed.reason).toBe("navigation_failed");
    expect(failed.summary).toContain("ERR_CONNECTION_RESET");
  });

  it("propagates cancellation before filling and never clicks", async () => {
    const browser = new FakeBrowser();
    const llm = new ScriptedLlmClient();
    const controller = new AbortController();
    controller.abort();
    await expect(
      applyJob({ browser, llm, model: "m" }, { ...baseInput(), signal: controller.signal }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(browser.clickedSelectors).toEqual([]);
    expect(llm.chatCalls).toHaveLength(0);
  });

  it("follows freehire redirect to an ATS host, applies ATS apply_path and uses its plugin", async () => {
    const freehireJob = makeJob({
      source: "freehire",
      externalId: "slug",
      url: "https://freehire.me/api/v1/go/slug?src=web",
      listingId: "77777777-7777-4777-8777-777777777777",
    });
    const atsPosting = "https://jobs.lever.co/acme/job-1";
    const atsApply = "https://jobs.lever.co/acme/job-1/apply";
    const browser = new FakeBrowser({
      redirects: { [freehireJob.url]: atsPosting },
      states: {
        [atsApply]: { url: atsApply, title: "Submit your application", text: "Submit your application" },
      },
    });
    browser.afterClickState = {
      url: "https://jobs.lever.co/acme/job-1/thanks",
      title: "Thanks",
      text: "Application submitted!",
    };
    const llm = new ScriptedLlmClient()
      .enqueueChat(finish({ submit_selector: "#btn-submit" }))
      .enqueueStructured({ outcome: "submitted", evidence: "Application submitted! at /thanks" });
    const result = await applyJob(
      { browser, llm, model: "m" },
      baseInput({ job: freehireJob, adapter: adapterForJob(freehireJob) }),
    );
    expect(result.status).toBe("applied");
    expect(result.platform).toBe("freehire:lever");
    expect(result.applyUrl).toBe(atsApply);
    expect(browser.navigatedUrls).toEqual([atsPosting, atsApply]);
    expect(llm.chatCalls[0]!.messages[0]!.content).toContain("lever plugin");
  });
});
