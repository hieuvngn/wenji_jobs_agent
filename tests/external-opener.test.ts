import { afterEach, describe, expect, it } from "vitest";
import { startUiServer, type StartedUiServer } from "../src/ui/server";
import { makeTempDir } from "./helpers";

describe("external opener injection", () => {
  let started: StartedUiServer | null = null;

  afterEach(async () => {
    if (started) await started.close();
    started = null;
  });

  it("uses the injected externalOpener for website account login", async () => {
    const home = makeTempDir();
    const opened: string[] = [];
    started = await startUiServer({
      port: 0,
      openBrowser: false,
      configOverrides: { homeDir: home, env: { JOB_AGENT_SITE_URL: "https://site.example" } },
      externalOpener: (url) => {
        opened.push(url);
      },
    });
    const origin = new URL(started.url).origin;
    const res = await fetch(`${origin}/api/account/login/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Job-Agent-Token": started.token,
        Origin: origin,
      },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(opened).toHaveLength(1);
    const authorizeUrl = new URL(opened[0]!);
    expect(authorizeUrl.origin).toBe("https://site.example");
    expect(authorizeUrl.pathname).toBe("/job-agent/connect");
    expect(authorizeUrl.searchParams.get("code_challenge")).toBeTruthy();
  });
});
