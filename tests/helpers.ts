import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BrowserActions,
  PageState,
  ToolResult,
} from "../src/browser/tools";
import type {
  ChatRequest,
  ChatResponse,
  LlmClient,
  StructuredRequest,
  ToolDefinition,
} from "../src/matching/llm";
import type { CandidateProfile, CvAttachment, JobPosting } from "../src/types";

export function makeTempDir(prefix = "job-agent-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeJob(overrides: Partial<JobPosting> = {}): JobPosting {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    listingId: "11111111-1111-4111-8111-111111111111",
    jobId: "22222222-2222-4222-8222-222222222222",
    source: "careerviet",
    externalId: "35C8C1AE",
    url: "https://careerviet.vn/vi/tim-viec-lam/nhan-vien-ke-toan.35C8C1AE.html",
    title: "Nhân Viên Kế Toán",
    company: "Công ty TNHH Xuân Vy",
    location: "Hồ Chí Minh",
    description: "Mô tả công việc\nYêu cầu công việc:\n- JavaScript\n- React\n- Docker",
    jdDescription: "Mô tả công việc kế toán tổng hợp.",
    jdRequirements: "Yêu cầu công việc:\n- JavaScript\n- React\n- Docker",
    jdBenefits: "Quyền lợi: bảo hiểm",
    salary: null,
    postedAt: "2026-12-15T00:00:00.000Z",
    validThrough: "2027-01-15T00:00:00.000Z",
    lifecycleStatus: "ACTIVE",
    ...overrides,
  };
}

export function makeProfile(overrides: Partial<CandidateProfile> = {}): CandidateProfile {
  return {
    ownerUserId: "33333333-3333-4333-8333-333333333333",
    email: "candidate@example.com",
    name: "Nguyễn Văn A",
    targetRole: "Kế toán",
    targetLocation: "Hồ Chí Minh",
    desiredSalary: "20 triệu",
    active: true,
    profileVersion: 3,
    cvLanguage: "vi",
    skills: [
      { code: "javascript", label: "JavaScript", source: "cv_evidence", confirmed: true },
      { code: "docker", label: "Docker", source: "candidate_declared", confirmed: true },
      { code: "react", label: "React", source: "candidate_declared", confirmed: false },
    ],
    cvBase: {
      id: "cv-base-1",
      version: 1,
      kind: "text",
      content: "Nguyễn Văn A\nKế toán tổng hợp, 5 năm kinh nghiệm",
      language: "vi",
      originalObjectKey: null,
    },
    resumeDocuments: [],
    pdfExports: [],
    cvText: "Nguyễn Văn A\nKế toán tổng hợp, 5 năm kinh nghiệm",
    ...overrides,
  };
}

export function makeCv(dir: string, name = "cv.pdf", content = "%PDF-1.4\nfake test cv\n"): CvAttachment {
  const file = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, content);
  return {
    kind: "custom",
    path: file,
    sha256: "deadbeef",
    label: name,
  };
}

export type ChatScript = ChatResponse | ((request: ChatRequest) => ChatResponse | Promise<ChatResponse>);
export type StructuredScript = unknown | ((request: StructuredRequest<unknown>) => unknown | Promise<unknown>);

export class ScriptedLlmClient implements LlmClient {
  chatQueue: ChatScript[] = [];
  structuredQueue: StructuredScript[] = [];
  chatCalls: ChatRequest[] = [];
  structuredCalls: Array<StructuredRequest<unknown>> = [];

  enqueueChat(...responses: ChatScript[]): this {
    this.chatQueue.push(...responses);
    return this;
  }

  enqueueStructured(...responses: StructuredScript[]): this {
    this.structuredQueue.push(...responses);
    return this;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    this.chatCalls.push(request);
    const next = this.chatQueue.shift();
    if (!next) throw new Error("ScriptedLlmClient: no scripted chat response left");
    return typeof next === "function" ? next(request) : next;
  }

  async structured<T>(request: StructuredRequest<T>): Promise<T> {
    this.structuredCalls.push(request as unknown as StructuredRequest<unknown>);
    const next = this.structuredQueue.shift();
    if (next === undefined) throw new Error("ScriptedLlmClient: no scripted structured response left");
    const value =
      typeof next === "function" ? await next(request as unknown as StructuredRequest<unknown>) : next;
    return request.parse(value);
  }
}

export function toolCallResponse(
  calls: Array<{ name: string; args: Record<string, unknown>; id?: string }>,
  content: string | null = null,
): ChatResponse {
  return {
    message: {
      role: "assistant",
      content,
      tool_calls: calls.map((call, index) => ({
        id: call.id ?? `call_${index + 1}`,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })),
    },
  };
}

export function textResponse(content: string): ChatResponse {
  return { message: { role: "assistant", content } };
}

export type FakeBrowserOptions = {
  states?: Record<string, PageState>;
  defaultState?: PageState;
  redirects?: Record<string, string>;
};

export class FakeBrowser implements BrowserActions {
  state: PageState = { url: "https://example.com/apply", title: "Apply", text: "Application form" };
  states: Record<string, PageState> = {};
  redirects: Record<string, string> = {};
  afterClickState: PageState | null = null;
  afterClickQueue: PageState[] = [];
  invalid = "";
  matchCount = 1;
  trialResult: { ok: boolean; error?: string } = { ok: true };
  clickResult: { clicked: boolean; mayHaveClicked: boolean; error?: string } = {
    clicked: true,
    mayHaveClicked: true,
  };
  passwordField = false;
  clicked = false;
  clickedSelectors: string[] = [];
  trialSelectors: string[] = [];
  navigations: string[] = [];
  navigatedUrls: string[] = [];
  screenshots: string[] = [];
  executed: Array<{ name: string; args: Record<string, unknown> }> = [];
  executeImpl: ((name: string, args: Record<string, unknown>) => Promise<ToolResult> | ToolResult) | null = null;

  constructor(options: FakeBrowserOptions = {}) {
    this.states = options.states ?? {};
    if (options.defaultState) this.state = options.defaultState;
    this.redirects = options.redirects ?? {};
  }

  definitions(): ToolDefinition[] {
    return [
      {
        type: "function",
        function: { name: "browser_snapshot", description: "snapshot", parameters: { type: "object", properties: {} } },
      },
    ];
  }

  async execute(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    this.executed.push({ name, args });
    if (this.executeImpl) return this.executeImpl(name, args);
    return { text: `Executed ${name}` };
  }

  async navigate(url: string): Promise<{ status: number | null; url: string; title: string }> {
    this.navigations.push(url);
    const finalUrl = this.redirects[url] ?? url;
    this.navigatedUrls.push(finalUrl);
    const next = this.states[url] ?? this.states[finalUrl];
    if (next) this.state = { ...next };
    else this.state = { url: finalUrl, title: "Page", text: "Page loaded" };
    return { status: 200, url: this.state.url || finalUrl, title: this.state.title };
  }

  async preview(): Promise<PageState> {
    return { ...this.state };
  }

  async hasPasswordField(): Promise<boolean> {
    return this.passwordField;
  }

  async screenshot(targetPath: string): Promise<void> {
    this.screenshots.push(targetPath);
  }

  async pageState(): Promise<PageState> {
    if (this.clicked && this.afterClickState) return { ...this.afterClickState };
    return { ...this.state };
  }

  async invalidFields(): Promise<string> {
    return this.invalid;
  }

  async countMatches(): Promise<number> {
    return this.matchCount;
  }

  async clickTrial(selector: string): Promise<{ ok: boolean; error?: string }> {
    this.trialSelectors.push(selector);
    return this.trialResult;
  }

  async click(selector: string): Promise<{ clicked: boolean; mayHaveClicked: boolean; error?: string }> {
    this.clickedSelectors.push(selector);
    const nextState = this.afterClickQueue.shift();
    if (nextState) this.afterClickState = nextState;
    this.clicked = true;
    return this.clickResult;
  }

  async close(): Promise<void> {
    // no-op
  }
}
