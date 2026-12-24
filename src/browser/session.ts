import fs from "node:fs";
import path from "node:path";
import { chromium, firefox, type BrowserContext, type Page } from "playwright";
import { isPackagedRuntime } from "../config";
import { AgentError } from "../errors";
import type { BrowserEngine } from "../types";
import { cookieDomainMatches } from "./login-status";
import { resolveBrowserBinary } from "./resolver";

export type BrowserLauncher = {
  firefox: Pick<typeof firefox, "launchPersistentContext">;
  chromium: Pick<typeof chromium, "launchPersistentContext">;
};

export type BrowserOpenOptions = {
  engine: BrowserEngine;
  profileDir: string;
  executablePath?: string | null;
  /**
   * Production CLI always leaves this false/undefined so the window is visible
   * to the user. Tests may pass true to run headless on a build machine.
   */
  headless?: boolean;
  locale?: string;
  launcher?: BrowserLauncher;
};

const LABELS: Record<BrowserEngine, string> = {
  firefox: "Firefox",
  chrome: "Google Chrome",
  brave: "Brave",
};

export function browserLabel(engine: BrowserEngine): string {
  return LABELS[engine];
}

/**
 * Visible, persistent browser session (Playwright Firefox or a Chromium-based
 * Chrome/Brave executable). Cookies/logins stay in the profile directory
 * between runs; nothing runs in an incognito/private context.
 */
export class BrowserSession {
  private readonly pages: Page[] = [];

  private constructor(
    readonly context: BrowserContext,
    readonly profileDir: string,
    readonly engine: BrowserEngine,
  ) {
    const attach = (page: Page) => {
      this.pages.push(page);
      page.on("close", () => {
        const index = this.pages.indexOf(page);
        if (index >= 0) this.pages.splice(index, 1);
      });
    };
    for (const page of context.pages()) attach(page);
    context.on("page", attach);
  }

  static async open(options: BrowserOpenOptions): Promise<BrowserSession> {
    fs.mkdirSync(options.profileDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(options.profileDir, 0o700);
    } catch {
      // best effort
    }
    const label = browserLabel(options.engine);
    const resolution = resolveBrowserBinary(options.engine, {
      configuredPath: options.executablePath ?? null,
    });
    if (options.engine !== "firefox" && resolution.invalidManualPath) {
      throw new AgentError(
        "BROWSER_NOT_FOUND",
        `Không tìm thấy trình duyệt ${label}: đường dẫn "${resolution.invalidManualPath}" không tồn tại hoặc không thể thực thi. Nhập lại đường dẫn trong Cài đặt → Trình duyệt.`,
      );
    }
    if (!resolution.path) {
      const hint =
        options.engine === "firefox"
          ? isPackagedRuntime()
            ? "Trình duyệt Firefox đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs."
            : 'Chạy "npx playwright install firefox" trong job-agent/.'
          : `Cài ${label} hoặc nhập đường dẫn thực thi trong Cài đặt → Trình duyệt.`;
      throw new AgentError("BROWSER_NOT_FOUND", `Không tìm thấy trình duyệt ${label}. ${hint}`);
    }
    const launcher = options.launcher ?? { firefox, chromium };
    const common = {
      headless: options.headless ?? false,
      viewport: { width: 1366, height: 900 },
      locale: options.locale ?? "vi-VN",
      acceptDownloads: false,
      timeout: 30_000,
    };
    try {
      const context =
        options.engine === "firefox"
          ? await launcher.firefox.launchPersistentContext(options.profileDir, common)
          : await launcher.chromium.launchPersistentContext(options.profileDir, {
              ...common,
              executablePath: resolution.path,
            });
      return new BrowserSession(context, options.profileDir, options.engine);
    } catch (error) {
      throw new AgentError(
        "BROWSER_LAUNCH_FAILED",
        `Không mở được ${label} (profile ${options.profileDir}, executable ${resolution.path}): ${(error as Error).message}. Kiểm tra trình duyệt đã cài và đóng cửa sổ khác đang dùng profile này.`,
      );
    }
  }

  get page(): Page {
    if (this.pages.length === 0) throw new AgentError("BROWSER_ERROR", "No open page in the browser context.");
    return this.pages[this.pages.length - 1]!;
  }

  async goto(url: string, timeoutMs = 30_000): Promise<{ status: number | null; url: string; title: string }> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new AgentError("INVALID_URL", `Invalid URL: ${url}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new AgentError("INVALID_URL", "Only http(s) URLs may be opened.");
    }
    const response = await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await this.page.waitForTimeout(800).catch(() => undefined);
    return {
      status: response?.status() ?? null,
      url: this.page.url(),
      title: await this.page.title().catch(() => ""),
    };
  }

  async screenshot(targetPath: string): Promise<void> {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
    await this.page.screenshot({ path: targetPath, fullPage: false });
    try {
      fs.chmodSync(targetPath, 0o600);
    } catch {
      // best effort
    }
  }

  /**
   * Remove cookies stored for the given hosts (including parent/child domains
   * that match the platform's cookie scope). Used by logout.
   */
  async clearCookiesForHosts(hosts: readonly string[]): Promise<number> {
    const normalized = hosts.map((host) => host.trim().toLowerCase()).filter(Boolean);
    if (normalized.length === 0) return 0;
    const cookies = await this.context.cookies();
    const targets = cookies.filter((cookie) =>
      normalized.some((host) => cookieDomainMatches(host, cookie.domain)),
    );
    const cleared = new Set<string>();
    for (const cookie of targets) {
      const key = `${cookie.domain}\u0000${cookie.name}\u0000${cookie.path}`;
      if (cleared.has(key)) continue;
      cleared.add(key);
      await this.context.clearCookies({ name: cookie.name, domain: cookie.domain, path: cookie.path });
    }
    return cleared.size;
  }

  async close(): Promise<void> {
    await this.context.close().catch(() => undefined);
  }
}
