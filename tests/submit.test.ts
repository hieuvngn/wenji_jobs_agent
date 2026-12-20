import { describe, expect, it } from "vitest";
import { submitAndVerify } from "../src/engine/submit";
import { FakeBrowser, ScriptedLlmClient } from "./helpers";

const before = { url: "https://example.com/apply", title: "Apply", text: "Form fields" };
const thanks = { url: "https://example.com/thanks", title: "Thanks", text: "Thank you for applying!" };

describe("submit and verify", () => {
  it("clicks once after trial, records the attempt right before clicking, and accepts confirmed submission", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    browser.afterClickState = thanks;
    const events: string[] = [];
    const originalClick = browser.click.bind(browser);
    browser.click = async (selector) => {
      events.push(`click:${selector}`);
      return originalClick(selector);
    };
    const llm = new ScriptedLlmClient().enqueueStructured({
      outcome: "submitted",
      evidence: "The page says 'Thank you for applying!' at /thanks",
    });
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#submit-application",
        guidance: "guide",
        summary: "filled",
        screenshotPath: "/tmp/proof.png",
        beforeClick: async () => {
          events.push("attempt-recorded");
        },
        settleTimeoutMs: 150,
        pollIntervalMs: 10,
      },
    );
    expect(events).toEqual(["attempt-recorded", "click:#submit-application"]);
    expect(outcome.verdict).toBe("submitted");
    expect(outcome.clicked).toBe(true);
    expect(outcome.submitAttempted).toBe(true);
    expect(outcome.evidence).toContain("Thank you");
    expect(outcome.finalUrl).toBe("https://example.com/thanks");
    expect(outcome.screenshotPath).toBe("/tmp/proof.png");
    expect(browser.screenshots).toEqual(["/tmp/proof.png"]);
    expect(browser.clickedSelectors).toEqual(["#submit-application"]);
    expect(llm.structuredCalls[0]!.system).toContain("A job application's submit control was just clicked");
  });

  it("never clicks or records an attempt when the send control is not actionable", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    browser.trialResult = { ok: false, error: "element is not visible" };
    const llm = new ScriptedLlmClient();
    let attempted = false;
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#submit-application",
        guidance: "g",
        summary: "s",
        screenshotPath: "/tmp/proof.png",
        beforeClick: async () => {
          attempted = true;
        },
        settleTimeoutMs: 50,
        pollIntervalMs: 10,
      },
    );
    expect(attempted).toBe(false);
    expect(browser.clickedSelectors).toEqual([]);
    expect(outcome.clicked).toBe(false);
    expect(outcome.submitAttempted).toBe(false);
    expect(outcome.verdict).toBe("unknown");
    expect(outcome.evidence).toContain("not visible");
    expect(llm.structuredCalls).toHaveLength(0);
  });

  it("treats unchanged page with invalid fields and unknown verdict as rejected", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    browser.afterClickState = before;
    browser.invalid = "Email (Please fill out this field)";
    const llm = new ScriptedLlmClient().enqueueStructured({
      outcome: "unknown",
      evidence: "The form is still on the page",
    });
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#submit",
        guidance: "g",
        summary: "s",
        screenshotPath: "/tmp/p.png",
        settleTimeoutMs: 50,
        pollIntervalMs: 10,
      },
    );
    expect(outcome.verdict).toBe("rejected");
    expect(outcome.invalidFields).toContain("Email");
    expect(outcome.evidence).toContain("form refused it");
    expect(outcome.submitAttempted).toBe(true);
  });

  it("returns unknown when the page changed but no confirmation is present", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    browser.afterClickState = { url: "https://example.com/apply", title: "Apply", text: "Submitting..." };
    const llm = new ScriptedLlmClient().enqueueStructured({
      outcome: "unknown",
      evidence: "Page says Submitting...",
    });
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#submit",
        guidance: "g",
        summary: "s",
        screenshotPath: "/tmp/p.png",
        settleTimeoutMs: 50,
        pollIntervalMs: 10,
      },
    );
    expect(outcome.verdict).toBe("unknown");
    expect(outcome.submitAttempted).toBe(true);
  });

  it("returns next_step with the new page state when the application moves on", async () => {
    const step2 = { url: "https://example.com/apply/step2", title: "Step 2", text: "Additional questions" };
    const browser = new FakeBrowser({ defaultState: before });
    browser.afterClickState = step2;
    const llm = new ScriptedLlmClient().enqueueStructured({
      outcome: "next_step",
      evidence: "Step 2 asks additional questions",
    });
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#next",
        guidance: "g",
        summary: "s",
        screenshotPath: "/tmp/p.png",
        settleTimeoutMs: 50,
        pollIntervalMs: 10,
      },
    );
    expect(outcome.verdict).toBe("next_step");
    expect(outcome.nextPage?.url).toBe("https://example.com/apply/step2");
  });

  it("does not accept submitted when the page did not change after clicking", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    browser.afterClickState = before;
    const llm = new ScriptedLlmClient().enqueueStructured({
      outcome: "submitted",
      evidence: "The model guessed it was submitted",
    });
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#submit",
        guidance: "g",
        summary: "s",
        screenshotPath: "/tmp/p.png",
        settleTimeoutMs: 40,
        pollIntervalMs: 10,
      },
    );
    expect(outcome.verdict).toBe("unknown");
    expect(outcome.evidence).toMatch(/page did not change/);
    expect(outcome.submitAttempted).toBe(true);
  });

  it("does not click when the pre-click hook refuses (e.g. rate limit)", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    const llm = new ScriptedLlmClient();
    await expect(
      submitAndVerify(
        { browser, llm, model: "m" },
        {
          submitSelector: "#submit",
          guidance: "g",
          summary: "s",
          screenshotPath: "/tmp/p.png",
          beforeClick: async () => {
            throw new Error("Rate limit reached");
          },
          settleTimeoutMs: 50,
          pollIntervalMs: 10,
        },
      ),
    ).rejects.toThrow("Rate limit reached");
    expect(browser.clickedSelectors).toEqual([]);
    expect(llm.structuredCalls).toHaveLength(0);
  });

  it("never reports submitted when verification fails", async () => {
    const browser = new FakeBrowser({ defaultState: before });
    browser.afterClickState = thanks;
    const llm = new ScriptedLlmClient().enqueueStructured(() => {
      throw new Error("model down");
    });
    const outcome = await submitAndVerify(
      { browser, llm, model: "m" },
      {
        submitSelector: "#submit",
        guidance: "g",
        summary: "s",
        screenshotPath: "/tmp/p.png",
        settleTimeoutMs: 50,
        pollIntervalMs: 10,
      },
    );
    expect(outcome.verdict).toBe("unknown");
    expect(outcome.evidence).toMatch(/could not be verified/);
    expect(outcome.submitAttempted).toBe(true);
  });
});
