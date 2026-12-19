import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrowserToolbox } from "../src/browser/tools";
import { BrowserSession } from "../src/browser/session";
import { applyJob } from "../src/engine/apply";
import type { StructuredRequest } from "../src/matching/llm";
import { makeJob, makeProfile, makeTempDir, ScriptedLlmClient, toolCallResponse } from "./helpers";

type TestServer = {
  baseUrl: string;
  submissions: Array<{ body: string; headers: http.IncomingHttpHeaders }>;
  close: () => Promise<void>;
};

function startServer(): Promise<TestServer> {
  const submissions: TestServer["submissions"] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/form") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html><head><meta charset="utf-8"><title>Apply Form</title></head>
<body>
  <h1>Application form</h1>
  <form method="POST" action="/submit" enctype="multipart/form-data">
    <label for="full_name">Full name</label>
    <input id="full_name" name="full_name" required>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required>
    <label for="resume">Resume</label>
    <input id="resume" name="resume" type="file" required>
    <label><input id="agree" type="checkbox" name="agree" required> I agree to submit this application</label>
    <button id="submit-application" type="submit">Submit application</button>
  </form>
</body></html>`);
      return;
    }
    if (req.method === "POST" && url.pathname === "/submit") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        submissions.push({ body, headers: req.headers });
        res.writeHead(303, { Location: "/thanks" });
        res.end();
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/thanks") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><head><title>Thank you</title></head><body><h1>Thank you for applying!</h1><p>Your application has been received.</p></body></html>");
      return;
    }
    if (req.method === "GET" && url.pathname === "/login") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end('<html><body><form><input type="email" name="email"><input type="password" name="password"><button>Sign in</button></form></body></html>');
      return;
    }
    if (req.method === "GET" && url.pathname === "/set-cookie") {
      res.writeHead(200, {
        "content-type": "text/html",
        "set-cookie": "session=persisted123; Path=/; Max-Age=3600",
      });
      res.end("<html><body>cookie set</body></html>");
      return;
    }
    if (req.method === "GET" && url.pathname === "/check-cookie") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><body>cookie:${req.headers.cookie ?? ""}</body></html>`);
      return;
    }
    res.writeHead(404, { "content-type": "text/html" });
    res.end("<html><body>Not found</body></html>");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        submissions,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

describe("real Firefox browser integration", () => {
  let server: TestServer;

  beforeAll(async () => {
    server = await startServer();
  });

  afterAll(async () => {
    await server.close();
  });

  it("fills a local form in Firefox, uploads the CV, submits once and verifies confirmation", async () => {
    const dir = makeTempDir();
    const cvPath = path.join(dir, "test-cv.pdf");
    fs.writeFileSync(cvPath, "%PDF-1.4\nTest candidate CV content\n");
    const profileDir = path.join(dir, "firefox-profile");
    const proofDir = path.join(dir, "proofs");
    const browser = await BrowserSession.open({ engine: "firefox", profileDir, headless: true });
    try {
      const toolbox = new BrowserToolbox({
        browser,
        allowedUploadPaths: [cvPath],
        screenshotDir: proofDir,
      });
      const job = makeJob({
        source: "test-local",
        listingId: "aaaaaaaa-1111-4111-8111-111111111111",
        url: `${server.baseUrl}/form`,
        title: "Local Test Role",
        company: "Local Co",
      });
      const llm = new ScriptedLlmClient();
      llm
        .enqueueChat(
          toolCallResponse([
            { name: "browser_snapshot", args: {} },
            { name: "browser_type", args: { selector: "#full_name", text: "Nguyễn Văn A" } },
            { name: "browser_type", args: { selector: "#email", text: "candidate@example.com" } },
            { name: "browser_upload_files", args: { selector: "#resume" } },
            { name: "browser_click", args: { selector: "#agree" } },
          ]),
          toolCallResponse([
            {
              name: "finish_form",
              args: {
                status: "ready",
                blocked_by: "none",
                missing: "none",
                summary: "Filled name, email, uploaded CV and ticked consent.",
                submit_selector: "#submit-application",
                submit_frame: [],
              },
            },
          ]),
        )
        .enqueueStructured((request: StructuredRequest<unknown>) =>
          String(request.user).includes("Thank you for applying")
            ? { outcome: "submitted", evidence: "The page says 'Thank you for applying!' at /thanks" }
            : { outcome: "unknown", evidence: "No confirmation text" },
        );
      let beforeSubmitCalls = 0;
      const result = await applyJob(
        { browser: toolbox, llm, model: "scripted-model" },
        {
          job,
          profile: makeProfile(),
          cv: { kind: "custom", path: cvPath, sha256: "test", label: "test-cv.pdf" },
          answersText: "full_name: Nguyễn Văn A\nemail: candidate@example.com",
          maxSteps: 10,
          dryRun: false,
          autoSubmit: true,
          confirmSubmit: async () => true,
          beforeSubmit: async () => {
            beforeSubmitCalls += 1;
          },
          screenshotDir: proofDir,
          settleTimeoutMs: 3000,
          pollIntervalMs: 200,
        },
      );
      expect(result.status).toBe("applied");
      expect(result.reason).toBe("submitted");
      expect(result.submitAttempted).toBe(true);
      expect(result.confirmation?.verdict).toBe("submitted");
      expect(result.confirmation?.finalUrl).toBe(`${server.baseUrl}/thanks`);
      expect(result.confirmation?.evidence).toContain("Thank you for applying");
      expect(beforeSubmitCalls).toBe(1);
      expect(server.submissions).toHaveLength(1);
      const body = server.submissions[0]!.body;
      expect(body).toContain("Nguyễn Văn A");
      expect(body).toContain("candidate@example.com");
      expect(body).toContain("test-cv.pdf");
      expect(body).toContain("%PDF-1.4");
      expect(result.confirmation?.screenshotPath).toBeTruthy();
      const shot = result.confirmation!.screenshotPath;
      expect(fs.existsSync(shot)).toBe(true);
      expect(fs.statSync(shot).size).toBeGreaterThan(1000);
      expect(fs.statSync(shot).mode & 0o777).toBe(0o600);
    } finally {
      await browser.close();
    }
  });

  it("restricts file uploads to the prepared CV path and exposes DOM tools", async () => {
    const dir = makeTempDir();
    const cvPath = path.join(dir, "cv.pdf");
    fs.writeFileSync(cvPath, "%PDF-1.4\ncv\n");
    const browser = await BrowserSession.open({ engine: "firefox", profileDir: path.join(dir, "profile"), headless: true });
    try {
      const toolbox = new BrowserToolbox({
        browser,
        allowedUploadPaths: [cvPath],
        screenshotDir: path.join(dir, "proofs"),
      });
      const nav = await toolbox.execute("browser_navigate", { url: `${server.baseUrl}/form` });
      expect(nav.isError).not.toBe(true);
      const refused = await toolbox.execute("browser_upload_files", {
        selector: "#resume",
        path: "/etc/passwd",
      });
      expect(refused.isError).toBe(true);
      expect(refused.text).toMatch(/Refused/);
      const uploaded = await toolbox.execute("browser_upload_files", { selector: "#resume" });
      expect(uploaded.isError).not.toBe(true);
      expect(uploaded.text).toContain("cv.pdf");
      const snapshot = await toolbox.execute("browser_snapshot", {});
      expect(snapshot.text).toContain("#full_name");
      expect(snapshot.text).toContain("#submit-application");
      const html = await toolbox.execute("browser_read_html", { selector: "form" });
      expect(html.text).toContain('action="/submit"');
      const title = await toolbox.execute("browser_evaluate", { expression: "document.title" });
      expect(title.text).toContain("Apply Form");
      const text = await toolbox.execute("browser_read_text", {});
      expect(text.text).toContain("Application form");
      const typed = await toolbox.execute("browser_type", { selector: "#email", text: "x@y.z" });
      expect(typed.text).toContain('"x@y.z"');
      const readback = await toolbox.execute("browser_evaluate", {
        expression: "document.querySelector('#email').value",
      });
      expect(readback.text).toContain("x@y.z");
      expect(await toolbox.hasPasswordField()).toBe(false);

      await toolbox.navigate(`${server.baseUrl}/login`);
      expect(await toolbox.hasPasswordField()).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it("keeps cookies in the persistent Firefox profile across opens", async () => {
    const dir = makeTempDir();
    const profileDir = path.join(dir, "profile");
    const first = await BrowserSession.open({ engine: "firefox", profileDir, headless: true });
    try {
      await first.goto(`${server.baseUrl}/set-cookie`);
    } finally {
      await first.close();
    }
    const second = await BrowserSession.open({ engine: "firefox", profileDir, headless: true });
    try {
      await second.goto(`${server.baseUrl}/check-cookie`);
      const text = await second.page.locator("body").innerText();
      expect(text).toContain("session=persisted123");
    } finally {
      await second.close();
    }
  });

  it("clears stored cookies for a host while keeping unrelated cookies", async () => {
    const dir = makeTempDir();
    const profileDir = path.join(dir, "profile");
    const browser = await BrowserSession.open({ engine: "firefox", profileDir, headless: true });
    try {
      await browser.goto(`${server.baseUrl}/set-cookie`);
      await browser.context.addCookies([
        { name: "other", value: "keep", domain: "example.com", path: "/" },
      ]);
      const cleared = await browser.clearCookiesForHosts(["127.0.0.1"]);
      expect(cleared).toBeGreaterThan(0);
      const after = await browser.context.cookies();
      expect(after.some((cookie) => cookie.name === "session" && cookie.domain === "127.0.0.1")).toBe(false);
      expect(after.some((cookie) => cookie.name === "other" && cookie.domain === "example.com")).toBe(true);
    } finally {
      await browser.close();
    }
  });
});
