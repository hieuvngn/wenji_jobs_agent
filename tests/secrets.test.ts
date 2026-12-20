import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendRedactedLog, createRedactor, redactSecrets, SecretStore } from "../src/store/secrets";
import { makeTempDir } from "./helpers";

describe("secrets", () => {
  it("encrypts secrets at rest and decrypts them with the key file", () => {
    const dir = makeTempDir();
    const store = new SecretStore(path.join(dir, "secrets.json"), path.join(dir, "secret.key"));
    store.set("workday_password", "SuperSecret!123");
    store.set("other", "second-value");

    const raw = fs.readFileSync(path.join(dir, "secrets.json"), "utf8");
    expect(raw).not.toContain("SuperSecret!123");
    expect(raw).not.toContain("second-value");
    expect(store.listNames()).toEqual(["other", "workday_password"]);
    expect(store.get("workday_password")).toBe("SuperSecret!123");
    expect(store.get("missing")).toBeNull();
    expect(fs.statSync(path.join(dir, "secret.key")).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, "secrets.json")).mode & 0o777).toBe(0o600);

    expect(store.unset("other")).toBe(true);
    expect(store.unset("other")).toBe(false);
    expect(store.listNames()).toEqual(["workday_password"]);
  });

  it("fails loudly when the key file was replaced", () => {
    const dir = makeTempDir();
    const store = new SecretStore(path.join(dir, "secrets.json"), path.join(dir, "secret.key"));
    store.set("token", "abc12345");
    fs.writeFileSync(path.join(dir, "secret.key"), Buffer.alloc(32, 7).toString("base64"));
    expect(() => store.get("token")).toThrow(/cannot be decrypted/i);
  });

  it("redacts known secret values and credential patterns", () => {
    const text = [
      "password is SuperSecret!123",
      "Authorization: Bearer abcdef1234567890",
      "Cookie: session=abc; other=def",
      'api_key="sk-live-1234567890"',
      "key sk-abcdefghij1234",
    ].join("\n");
    const redacted = redactSecrets(text, ["SuperSecret!123"]);
    expect(redacted).not.toContain("SuperSecret!123");
    expect(redacted).not.toContain("abcdef1234567890");
    expect(redacted).not.toContain("session=abc");
    expect(redacted).not.toContain("sk-live-1234567890");
    expect(redacted).not.toContain("sk-abcdefghij1234");
    expect(redacted).toContain("***");

    const redactor = createRedactor();
    redactor.add("dynamic-secret");
    expect(redactor("value dynamic-secret")).toBe("value ***");
  });

  it("writes redacted log files with owner-only permissions", () => {
    const dir = makeTempDir();
    const log = path.join(dir, "logs", "trace.log");
    appendRedactedLog(log, "Authorization: Bearer secret-token-1234", createRedactor());
    const content = fs.readFileSync(log, "utf8");
    expect(content).not.toContain("secret-token-1234");
    expect(fs.statSync(log).mode & 0o777).toBe(0o600);
  });
});
