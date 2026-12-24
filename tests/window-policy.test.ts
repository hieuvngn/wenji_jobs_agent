import { describe, expect, it } from "vitest";
import { classifyAppUrl, parseHttpUrl } from "../electron/window-policy";

describe("Electron window policy", () => {
  const origin = "http://127.0.0.1:4310";

  it("allows only the local app origin and routes http(s) links externally", () => {
    expect(classifyAppUrl("http://127.0.0.1:4310/jobs", origin)).toBe("same-origin");
    expect(classifyAppUrl("http://127.0.0.1:4310/api/jobs", origin)).toBe("same-origin");
    expect(classifyAppUrl("https://itviec.com/jobs", origin)).toBe("external");
    expect(classifyAppUrl("http://example.com/apply", origin)).toBe("external");
    expect(classifyAppUrl("file:///etc/passwd", origin)).toBe("blocked");
    expect(classifyAppUrl("javascript:alert(1)", origin)).toBe("blocked");
    expect(classifyAppUrl("not-a-url", origin)).toBe("blocked");
  });

  it("only accepts http(s) URLs for external opening", () => {
    expect(parseHttpUrl("https://example.com/a")?.href).toBe("https://example.com/a");
    expect(parseHttpUrl("mailto:a@b.c")).toBeNull();
    expect(parseHttpUrl("javascript:alert(1)")).toBeNull();
    expect(parseHttpUrl("file:///tmp/a")).toBeNull();
  });
});
