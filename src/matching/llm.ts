import { CancelledError, LlmError } from "../errors";
import { redactSecrets } from "../store/secrets";
import type { LlmApiFormat, LlmProviderConfig } from "../types";

export type ToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
};

export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  toolChoice?: "auto" | "none" | { type: "function"; function: { name: string } };
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type ChatResponse = {
  message: {
    role: "assistant";
    content: string | null;
    tool_calls?: ToolCall[];
  };
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  requestId?: string;
};

export type StructuredRequest<T> = {
  model: string;
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  parse: (value: unknown) => T;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export interface LlmClient {
  chat(request: ChatRequest): Promise<ChatResponse>;
  structured<T>(request: StructuredRequest<T>): Promise<T>;
}

export type OpenAiCompatibleOptions = {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
};

export type AnthropicCompatibleOptions = OpenAiCompatibleOptions;

type HttpClientOptions = {
  apiKey: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
};

const RETRYABLE_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const MAX_RETRY_WAIT_MS = 30_000;

function defaultSleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, MAX_RETRY_WAIT_MS);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) {
    const diff = date - Date.now();
    return diff > 0 ? Math.min(diff, MAX_RETRY_WAIT_MS) : null;
  }
  return null;
}

abstract class BaseLlmClient implements LlmClient {
  protected readonly apiKey: string;
  protected readonly timeoutMs: number;
  protected readonly fetchImpl: typeof fetch;
  protected readonly sleep: (ms: number) => Promise<void>;
  protected readonly maxRetries: number;

  constructor(options: HttpClientOptions) {
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.maxRetries = options.maxRetries ?? 3;
  }

  protected async requestJson(
    endpoint: string,
    headers: Record<string, string>,
    body: unknown,
    request: Pick<ChatRequest, "timeoutMs" | "signal">,
  ): Promise<{ payload: unknown; response: Response }> {
    let lastError: LlmError | null = null;
    const attempts = this.maxRetries + 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (request.signal?.aborted) throw new CancelledError();
      const timeoutMs = request.timeoutMs ?? this.timeoutMs;
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

      let response: Response;
      try {
        response = await this.fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        if (request.signal?.aborted) throw new CancelledError();
        const reason = (error as Error).name === "TimeoutError" ? "request timed out" : "network error";
        lastError = new LlmError(`LLM ${reason}`, { retryable: true });
        if (attempt < attempts - 1) {
          await this.sleep(Math.min(1000 * 2 ** attempt, MAX_RETRY_WAIT_MS));
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        const safeText = redactSecrets(text, [this.apiKey]).replace(/\s+/g, " ").slice(0, 300);
        const retryable = RETRYABLE_STATUSES.has(response.status);
        lastError = new LlmError(`LLM request failed (HTTP ${response.status}): ${safeText}`, {
          status: response.status,
          retryable,
        });
        if (retryable && attempt < attempts - 1) {
          const wait = retryAfterMs(response) ?? Math.min(1000 * 2 ** attempt, MAX_RETRY_WAIT_MS);
          await this.sleep(wait);
          continue;
        }
        throw lastError;
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new LlmError("LLM returned invalid JSON", { status: response.status });
      }
      return { payload, response };
    }
    throw lastError ?? new LlmError("LLM request failed");
  }

  abstract chat(request: ChatRequest): Promise<ChatResponse>;

  async structured<T>(request: StructuredRequest<T>): Promise<T> {
    const tool: ToolDefinition = {
      type: "function",
      function: {
        name: request.schemaName,
        description: "Report the result as structured data matching the schema.",
        parameters: request.schema,
      },
    };
    const response = await this.chat({
      model: request.model,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      tools: [tool],
      toolChoice: { type: "function", function: { name: request.schemaName } },
      temperature: request.temperature ?? 0,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });
    const call = response.message.tool_calls?.find(
      (item) => item.function.name === request.schemaName,
    ) ?? response.message.tool_calls?.[0];
    let raw: string | null = null;
    if (call) {
      raw = call.function.arguments;
    } else if (response.message.content) {
      const content = response.message.content.trim();
      const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(content);
      raw = fenced?.[1] ?? content;
    }
    if (!raw) {
      throw new LlmError(`LLM did not return structured result "${request.schemaName}"`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new LlmError(`LLM returned invalid JSON for "${request.schemaName}"`);
    }
    return request.parse(parsed);
  }
}

/** OpenAI-compatible chat completions client with bounded retries and secret-safe errors. */
export class OpenAiCompatibleClient extends BaseLlmClient {
  private readonly baseUrl: string;

  constructor(options: OpenAiCompatibleOptions) {
    super(options);
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
  }

  private endpoint(): string {
    if (/\/chat\/completions$/.test(this.baseUrl)) return this.baseUrl;
    return `${this.baseUrl}/chat/completions`;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages.map((message) => {
        const out: Record<string, unknown> = { role: message.role, content: message.content };
        if (message.tool_calls) out.tool_calls = message.tool_calls;
        if (message.tool_call_id) out.tool_call_id = message.tool_call_id;
        if (message.name) out.name = message.name;
        return out;
      }),
    };
    if (request.tools && request.tools.length > 0) body.tools = request.tools;
    if (request.toolChoice) body.tool_choice = request.toolChoice;
    if (request.temperature !== undefined) body.temperature = request.temperature;

    const { payload, response } = await this.requestJson(
      this.endpoint(),
      {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body,
      request,
    );
    const root = payload as {
      choices?: Array<{
        message?: { role?: string; content?: string | null; tool_calls?: ToolCall[] };
      }>;
      usage?: ChatResponse["usage"];
      id?: string;
    };
    const message = root.choices?.[0]?.message;
    if (!message) {
      throw new LlmError("LLM response has no message choices", { status: response.status });
    }
    return {
      message: {
        role: "assistant",
        content: message.content ?? null,
        ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
      },
      ...(root.usage ? { usage: root.usage } : {}),
      ...(root.id ? { requestId: String(response.headers.get("x-request-id") ?? root.id) } : {}),
    };
  }
}

type AnthropicContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string };

type AnthropicMessage = {
  role: "user" | "assistant";
  content: AnthropicContentBlock[];
};

function parseToolArguments(raw: string | undefined): unknown {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function toAnthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  const append = (role: "user" | "assistant", blocks: AnthropicContentBlock[]) => {
    if (blocks.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      append("user", [
        {
          type: "tool_result",
          tool_use_id: message.tool_call_id ?? "",
          content: message.content ?? "",
        },
      ]);
      continue;
    }
    if (message.role === "assistant") {
      const blocks: AnthropicContentBlock[] = [];
      if (message.content) blocks.push({ type: "text", text: message.content });
      for (const call of message.tool_calls ?? []) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: parseToolArguments(call.function.arguments),
        });
      }
      if (blocks.length === 0) blocks.push({ type: "text", text: "" });
      append("assistant", blocks);
      continue;
    }
    const blocks: AnthropicContentBlock[] = [];
    if (message.content !== null && message.content !== undefined) {
      blocks.push({ type: "text", text: message.content });
    }
    if (blocks.length === 0) blocks.push({ type: "text", text: "" });
    append("user", blocks);
  }
  return out;
}

type AnthropicPayloadBlock = {
  type?: unknown;
  text?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
};

type AnthropicPayload = {
  id?: string;
  content?: AnthropicPayloadBlock[];
  usage?: { input_tokens?: number; output_tokens?: number };
};

/** Anthropic Messages API client (native Anthropic or Anthropic-compatible proxies). */
export class AnthropicCompatibleClient extends BaseLlmClient {
  private readonly baseUrl: string;

  constructor(options: AnthropicCompatibleOptions) {
    super(options);
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
  }

  private endpoint(): string {
    if (/\/messages$/.test(this.baseUrl)) return this.baseUrl;
    if (/\/v1$/.test(this.baseUrl)) return `${this.baseUrl}/messages`;
    return `${this.baseUrl}/v1/messages`;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const system = request.messages
      .filter((message) => message.role === "system")
      .map((message) => message.content ?? "")
      .filter((part) => part.trim().length > 0)
      .join("\n\n");
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: 4096,
      messages: toAnthropicMessages(request.messages),
    };
    if (system) body.system = system;
    if (request.temperature !== undefined) body.temperature = request.temperature;

    if (request.tools && request.tools.length > 0 && request.toolChoice !== "none") {
      body.tools = request.tools.map((tool) => ({
        name: tool.function.name,
        description: tool.function.description,
        input_schema: tool.function.parameters,
      }));
      if (request.toolChoice === "auto") {
        body.tool_choice = { type: "auto" };
      } else if (request.toolChoice && typeof request.toolChoice === "object") {
        body.tool_choice = { type: "tool", name: request.toolChoice.function.name };
      }
    }

    const { payload, response } = await this.requestJson(
      this.endpoint(),
      {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body,
      request,
    );
    const root = payload as AnthropicPayload;
    if (!Array.isArray(root.content)) {
      throw new LlmError("LLM response has no content blocks", { status: response.status });
    }
    const textParts: string[] = [];
    const toolCalls: ToolCall[] = [];
    for (const block of root.content) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "text" && typeof block.text === "string") {
        textParts.push(block.text);
      } else if (
        block.type === "tool_use" &&
        typeof block.id === "string" &&
        typeof block.name === "string"
      ) {
        toolCalls.push({
          id: block.id,
          type: "function",
          function: {
            name: block.name,
            arguments: JSON.stringify(block.input ?? {}),
          },
        });
      }
    }
    const content = textParts.length > 0 ? textParts.join("\n") : null;
    const usage =
      root.usage &&
      (typeof root.usage.input_tokens === "number" || typeof root.usage.output_tokens === "number")
        ? {
            ...(typeof root.usage.input_tokens === "number" ? { prompt_tokens: root.usage.input_tokens } : {}),
            ...(typeof root.usage.output_tokens === "number" ? { completion_tokens: root.usage.output_tokens } : {}),
            total_tokens: (root.usage.input_tokens ?? 0) + (root.usage.output_tokens ?? 0),
          }
        : undefined;
    return {
      message: {
        role: "assistant",
        content,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      },
      ...(usage ? { usage } : {}),
      ...(root.id ? { requestId: String(response.headers.get("x-request-id") ?? root.id) } : {}),
    };
  }
}

export type CreateLlmClientOptions = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
};

/** Build the protocol client matching the configured provider/API format. */
export function createLlmClientFromConfig(
  config: LlmProviderConfig,
  options: CreateLlmClientOptions = {},
): LlmClient {
  if (!config.apiKey) {
    throw new LlmError("LLM API key is not configured");
  }
  const common = {
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    timeoutMs: config.timeoutMs,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
    ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
  };
  const format: LlmApiFormat = config.apiFormat;
  return format === "anthropic"
    ? new AnthropicCompatibleClient(common)
    : new OpenAiCompatibleClient(common);
}
