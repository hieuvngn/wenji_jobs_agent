import { describe, expect, it } from "vitest";
import { CancelledError, LlmError } from "../src/errors";
import { AnthropicCompatibleClient, OpenAiCompatibleClient, createLlmClientFromConfig } from "../src/matching/llm";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("OpenAI-compatible LLM client", () => {
  it("calls /chat/completions with auth header and returns the assistant message", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const client = new OpenAiCompatibleClient({
      baseUrl: "https://llm.example/v1/",
      apiKey: "test-key",
      timeoutMs: 5000,
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        seenInit = init;
        return jsonResponse({
          choices: [{ message: { role: "assistant", content: "hello" } }],
          usage: { total_tokens: 10 },
        });
      },
    });
    const response = await client.chat({
      model: "model-a",
      messages: [{ role: "user", content: "hi" }],
      temperature: 0,
    });
    expect(seenUrl).toBe("https://llm.example/v1/chat/completions");
    expect((seenInit?.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = JSON.parse(String(seenInit?.body));
    expect(body.model).toBe("model-a");
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(response.message.content).toBe("hello");
    expect(response.usage?.total_tokens).toBe(10);
  });

  it("retries transient failures with backoff", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new OpenAiCompatibleClient({
      baseUrl: "https://llm.example/v1",
      apiKey: "test-key",
      timeoutMs: 5000,
      maxRetries: 2,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response("busy", { status: 503 });
        return jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" } }] });
      },
    });
    const response = await client.chat({ model: "m", messages: [{ role: "user", content: "x" }] });
    expect(response.message.content).toBe("ok");
    expect(calls).toBe(2);
    expect(sleeps).toEqual([1000]);
  });

  it("does not retry auth failures and redacts keys from error messages", async () => {
    let calls = 0;
    const client = new OpenAiCompatibleClient({
      baseUrl: "https://llm.example/v1",
      apiKey: "sk-secret-key-12345678",
      timeoutMs: 5000,
      sleep: async () => undefined,
      fetchImpl: async () => {
        calls += 1;
        return new Response("bad key sk-secret-key-12345678 with Bearer sk-otherkey12345", { status: 401 });
      },
    });
    await expect(client.chat({ model: "m", messages: [{ role: "user", content: "x" }] })).rejects.toMatchObject({
      name: "LlmError",
      status: 401,
      retryable: false,
    });
    expect(calls).toBe(1);
    try {
      await client.chat({ model: "m", messages: [{ role: "user", content: "x" }] });
    } catch (error) {
      expect((error as LlmError).message).not.toContain("sk-secret-key-12345678");
      expect((error as LlmError).message).not.toContain("sk-otherkey12345");
    }
  });

  it("structured() forces a tool call and parses its arguments", async () => {
    let body: Record<string, unknown> = {};
    const client = new OpenAiCompatibleClient({
      baseUrl: "https://llm.example/v1",
      apiKey: "k",
      timeoutMs: 5000,
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return jsonResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: { name: "report_match", arguments: JSON.stringify({ score: 4, reason: "good" }) },
                  },
                ],
              },
            },
          ],
        });
      },
    });
    const result = await client.structured({
      model: "m",
      system: "sys",
      user: "usr",
      schemaName: "report_match",
      schema: { type: "object", properties: { score: { type: "number" } }, required: ["score"] },
      parse: (value) => value as { score: number; reason: string },
    });
    expect(result).toEqual({ score: 4, reason: "good" });
    expect(body.tool_choice).toEqual({ type: "function", function: { name: "report_match" } });
    expect((body.tools as Array<{ function: { name: string } }>)[0]!.function.name).toBe("report_match");
  });

  it("structured() falls back to fenced JSON content", async () => {
    const client = new OpenAiCompatibleClient({
      baseUrl: "https://llm.example/v1",
      apiKey: "k",
      timeoutMs: 5000,
      fetchImpl: async () =>
        jsonResponse({
          choices: [{ message: { role: "assistant", content: '```json\n{"outcome":"submitted","evidence":"thanks"}\n```' } }],
        }),
    });
    const result = await client.structured({
      model: "m",
      system: "sys",
      user: "usr",
      schemaName: "submit_outcome",
      schema: { type: "object" },
      parse: (value) => value as { outcome: string },
    });
    expect(result.outcome).toBe("submitted");
  });

  it("returns CancelledError when the external signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const client = new OpenAiCompatibleClient({
      baseUrl: "https://llm.example/v1",
      apiKey: "k",
      timeoutMs: 5000,
      fetchImpl: async () => {
        throw new Error("should not be called");
      },
    });
    await expect(
      client.chat({ model: "m", messages: [{ role: "user", content: "x" }], signal: controller.signal }),
    ).rejects.toBeInstanceOf(CancelledError);
  });
});

describe("Anthropic-compatible LLM client", () => {
  it("calls /v1/messages with Anthropic headers and maps messages, tools and responses", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const client = new AnthropicCompatibleClient({
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-ant-test",
      timeoutMs: 5000,
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        seenInit = init;
        return jsonResponse({
          id: "msg_123",
          role: "assistant",
          content: [
            { type: "text", text: "Checking the form." },
            { type: "tool_use", id: "toolu_1", name: "read_page", input: { selector: "body" } },
          ],
          usage: { input_tokens: 12, output_tokens: 8 },
        });
      },
    });
    const response = await client.chat({
      model: "claude-sonnet-4-5",
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Fill it." },
        { role: "assistant", content: "One moment", tool_calls: [{ id: "toolu_prev", type: "function", function: { name: "read_page", arguments: "{\"selector\":\"#a\"}" } }] },
        { role: "tool", tool_call_id: "toolu_prev", content: "page text" },
      ],
      tools: [
        {
          type: "function",
          function: { name: "read_page", description: "Read the page", parameters: { type: "object", properties: { selector: { type: "string" } } } },
        },
      ],
      toolChoice: "auto",
      temperature: 0,
    });
    expect(seenUrl).toBe("https://api.anthropic.com/v1/messages");
    const headers = seenInit?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-ant-test");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(headers.authorization).toBeUndefined();
    const body = JSON.parse(String(seenInit?.body));
    expect(body.model).toBe("claude-sonnet-4-5");
    expect(body.system).toBe("You are helpful.");
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.tools).toEqual([
      {
        name: "read_page",
        description: "Read the page",
        input_schema: { type: "object", properties: { selector: { type: "string" } } },
      },
    ]);
    expect(body.tool_choice).toEqual({ type: "auto" });
    expect(body.messages).toHaveLength(3);
    expect(body.messages[0]).toEqual({
      role: "user",
      content: [{ type: "text", text: "Fill it." }],
    });
    expect(body.messages[1]).toEqual({
      role: "assistant",
      content: [
        { type: "text", text: "One moment" },
        { type: "tool_use", id: "toolu_prev", name: "read_page", input: { selector: "#a" } },
      ],
    });
    expect(body.messages[2]).toEqual({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "toolu_prev", content: "page text" }],
    });
    expect(response.message.content).toBe("Checking the form.");
    expect(response.message.tool_calls).toEqual([
      { id: "toolu_1", type: "function", function: { name: "read_page", arguments: "{\"selector\":\"body\"}" } },
    ]);
    expect(response.usage).toEqual({ prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 });
    expect(response.requestId).toBe("msg_123");
  });

  it("supports base URLs ending with /v1 and forced tool choice for structured()", async () => {
    let seenUrl = "";
    let body: Record<string, unknown> = {};
    const client = new AnthropicCompatibleClient({
      baseUrl: "https://api.anthropic.com/v1/",
      apiKey: "k",
      timeoutMs: 5000,
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        body = JSON.parse(String(init?.body));
        return jsonResponse({
          id: "msg_456",
          content: [{ type: "tool_use", id: "toolu_2", name: "report_match", input: { score: 4, reason: "good" } }],
        });
      },
    });
    const result = await client.structured({
      model: "claude-sonnet-4-5",
      system: "sys",
      user: "usr",
      schemaName: "report_match",
      schema: { type: "object", properties: { score: { type: "number" } }, required: ["score"] },
      parse: (value) => value as { score: number; reason: string },
    });
    expect(seenUrl).toBe("https://api.anthropic.com/v1/messages");
    expect(body.tool_choice).toEqual({ type: "tool", name: "report_match" });
    expect((body.tools as Array<{ name: string }>)[0]!.name).toBe("report_match");
    expect(result).toEqual({ score: 4, reason: "good" });
  });

  it("retries transient failures and redacts keys from errors", async () => {
    let calls = 0;
    const client = new AnthropicCompatibleClient({
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-ant-secret-key-12345678",
      timeoutMs: 5000,
      maxRetries: 2,
      sleep: async () => undefined,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response("overloaded", { status: 529 });
        if (calls === 2) return new Response("bad key sk-ant-secret-key-12345678", { status: 401 });
        return jsonResponse({ content: [{ type: "text", text: "ok" }] });
      },
    });
    await expect(client.chat({ model: "m", messages: [{ role: "user", content: "x" }] })).rejects.toMatchObject({
      status: 401,
    });
    expect(calls).toBe(2);
    try {
      await client.chat({ model: "m", messages: [{ role: "user", content: "x" }] });
    } catch (error) {
      expect((error as Error).message).not.toContain("sk-ant-secret-key-12345678");
    }
  });

  it("factory selects OpenAI-compatible or Anthropic-compatible clients from config", () => {
    const openai = createLlmClientFromConfig({
      provider: "openai",
      apiFormat: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "k",
      model: "gpt-4o-mini",
      matchModel: "gpt-4o-mini",
      timeoutMs: 5000,
    });
    expect(openai).toBeInstanceOf(OpenAiCompatibleClient);
    const anthropic = createLlmClientFromConfig({
      provider: "custom",
      apiFormat: "anthropic",
      baseUrl: "https://proxy.example",
      apiKey: "k",
      model: "claude-sonnet-4-5",
      matchModel: "claude-sonnet-4-5",
      timeoutMs: 5000,
    });
    expect(anthropic).toBeInstanceOf(AnthropicCompatibleClient);
  });
});
