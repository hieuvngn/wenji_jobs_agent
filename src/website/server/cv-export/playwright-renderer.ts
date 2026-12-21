import type { PdfRenderer } from "./types";

/**
 * Production PdfRenderer: headless Chromium via Playwright, following core's
 * `generate-pdf.mjs` hardening that matters for untrusted CV/JD content —
 * JavaScript disabled in a fresh context per document and every non-document
 * request aborted by route, so markup built from a posting cannot beacon
 * out or load local files into the PDF. Our ATS HTML is fully self-contained
 * (inline CSS, no external assets), so `setContent` needs no file origin.
 *
 * The browser and the concurrency limit are process-wide: every
 * `createPlaywrightPdfRenderer()` (one per request/factory) shares the same
 * Chromium instance and render queue, so a 1 vCPU server never runs more than
 * one headless render at a time (configurable via `maxConcurrency` or
 * `CV_PDF_RENDER_CONCURRENCY`). Each render still gets a fresh browser
 * context, closed in `finally`; browser launch failures are retried by the
 * next render, and the browser is closed on disconnect/shutdown.
 *
 * `playwright` is imported dynamically so unit tests that inject a fake
 * renderer never need a browser installed.
 */

type PlaywrightRoute = { abort(): Promise<void> | void };
type PlaywrightPage = {
  route(pattern: string, handler: (route: PlaywrightRoute) => void | Promise<void>): Promise<void>;
  setContent(html: string, options?: { waitUntil?: "load" | "domcontentloaded" }): Promise<void>;
  pdf(options: {
    format?: string;
    printBackground?: boolean;
    preferCSSPageSize?: boolean;
  }): Promise<Uint8Array>;
};
type PlaywrightContext = { newPage(): Promise<PlaywrightPage>; close(): Promise<void> };
export type PlaywrightBrowser = {
  newContext(options: { javaScriptEnabled?: boolean }): Promise<PlaywrightContext>;
  close(): Promise<void>;
  isConnected?(): boolean;
  on?(event: "disconnected", listener: () => void): void;
};
export type PlaywrightChromium = {
  launch(options: { headless: boolean }): Promise<PlaywrightBrowser>;
};

export type PlaywrightPdfRendererOptions = {
  /** Cap on concurrent renders across the whole process. First caller wins. */
  maxConcurrency?: number;
  /** Injectable launcher for tests; production loads the `playwright` package. */
  chromium?: PlaywrightChromium;
};

const DEFAULT_MAX_CONCURRENCY = 1;

/** FIFO counting semaphore, shared by every renderer instance. */
type Semaphore = { acquire(): Promise<() => void> };
let semaphore: Semaphore | null = null;

function requestedConcurrency(options?: PlaywrightPdfRendererOptions): number {
  const raw = options?.maxConcurrency ?? Number(process.env.CV_PDF_RENDER_CONCURRENCY);
  if (Number.isFinite(raw) && raw >= 1) return Math.max(1, Math.floor(raw));
  return DEFAULT_MAX_CONCURRENCY;
}

function getSemaphore(options?: PlaywrightPdfRendererOptions): Semaphore {
  if (!semaphore) {
    const limit = requestedConcurrency(options);
    let active = 0;
    let queue: Array<() => void> = [];

    const release = () => {
      active -= 1;
      const next = queue.shift();
      if (next) next();
    };

    semaphore = {
      acquire() {
        return new Promise<() => void>((resolve) => {
          const attempt = () => {
            if (active < limit) {
              active += 1;
              resolve(release);
              return;
            }
            queue.push(attempt);
          };
          attempt();
        });
      },
    };
  }
  return semaphore;
}

let browserPromise: Promise<PlaywrightBrowser> | null = null;
let browserLauncher: PlaywrightChromium | null = null;

async function loadChromium(
  options?: PlaywrightPdfRendererOptions,
): Promise<PlaywrightChromium> {
  if (options?.chromium) return options.chromium;
  const { chromium } = await import("playwright");
  return chromium as unknown as PlaywrightChromium;
}

async function getBrowser(chromium: PlaywrightChromium): Promise<PlaywrightBrowser> {
  const current = browserPromise;
  if (current && browserLauncher === chromium) return current;
  if (current) {
    // A different launcher (tests) must not inherit another one's browser.
    await closeSharedPlaywrightBrowser();
  }

  browserLauncher = chromium;
  const launched = chromium.launch({ headless: true }).then((browser) => {
    browser.on?.("disconnected", () => {
      if (browserPromise === launched) {
        browserPromise = null;
        browserLauncher = null;
      }
    });
    return browser;
  });
  browserPromise = launched;
  try {
    return await launched;
  } catch (error) {
    if (browserPromise === launched) {
      browserPromise = null;
      browserLauncher = null;
    }
    throw error;
  }
}

/** Closes the process-wide browser and makes the next render relaunch it. */
export async function closeSharedPlaywrightBrowser(): Promise<void> {
  const pending = browserPromise;
  browserPromise = null;
  browserLauncher = null;
  if (!pending) return;
  try {
    const browser = await pending;
    await browser.close();
  } catch {
    // A browser that failed to launch or already disconnected needs no close.
  }
}

let shutdownHooksInstalled = false;

function installShutdownHooks(): void {
  if (shutdownHooksInstalled) return;
  shutdownHooksInstalled = true;
  // Do not call process.exit here: Next's own SIGTERM/SIGINT cleanup owns the
  // shutdown; we release the browser. Playwright's own launch/exit handling
  // reaps the Chromium child if the process exits abruptly.
  const onSignal = () => {
    void closeSharedPlaywrightBrowser();
  };
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);
}

/** Test seam: closes the browser and lets the next call reconfigure limits. */
export async function resetPlaywrightPdfRendererForTests(): Promise<void> {
  await closeSharedPlaywrightBrowser();
  semaphore = null;
}

export function createPlaywrightPdfRenderer(
  options?: PlaywrightPdfRendererOptions,
): PdfRenderer {
  installShutdownHooks();
  return {
    async render({ html }) {
      const release = await getSemaphore(options).acquire();
      try {
        const chromium = await loadChromium(options);
        const browser = await getBrowser(chromium);
        const context = await browser.newContext({ javaScriptEnabled: false });
        try {
          const page = await context.newPage();
          await page.route("**/*", (route) => route.abort());
          await page.setContent(html, { waitUntil: "load" });
          const bytes = await page.pdf({
            format: "A4",
            printBackground: true,
            preferCSSPageSize: true,
          });
          return new Uint8Array(bytes);
        } finally {
          await context.close().catch(() => undefined);
        }
      } finally {
        release();
      }
    },
  };
}
