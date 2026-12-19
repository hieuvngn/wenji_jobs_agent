import path from "node:path";
import type { Frame, Locator, Page } from "playwright";
import { AgentError } from "../errors";
import type { ToolDefinition } from "../matching/llm";
import { createRedactor, type Redactor } from "../store/secrets";
import type { BrowserSession } from "./session";

export type ToolResult = { text: string; isError?: boolean };

export type PageState = { url: string; title: string; text: string };

export interface BrowserActions {
  definitions(): ToolDefinition[];
  execute(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  navigate(url: string): Promise<{ status: number | null; url: string; title: string }>;
  preview(): Promise<PageState>;
  hasPasswordField(): Promise<boolean>;
  screenshot(targetPath: string): Promise<void>;
  pageState(submitFrame?: string[]): Promise<PageState>;
  invalidFields(frame?: string[]): Promise<string>;
  countMatches(selector: string, frame?: string[]): Promise<number>;
  clickTrial(selector: string, frame?: string[]): Promise<{ ok: boolean; error?: string }>;
  click(selector: string, frame?: string[]): Promise<{ clicked: boolean; mayHaveClicked: boolean; error?: string }>;
  close(): Promise<void>;
}

const MAX_SNAPSHOT_ELEMENTS = 120;
const MAX_SNAPSHOT_TEXT = 1800;
const MAX_TOOL_TEXT = 12_000;

export function frameArg(args: Record<string, unknown>): string[] | undefined {
  const value = args.frame;
  if (!Array.isArray(value)) return undefined;
  const chain = value.filter((part): part is string => typeof part === "string" && part.trim().length > 0);
  return chain.length > 0 ? chain : undefined;
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AgentError("TOOL_ARGS", `Missing or empty string argument "${field}".`);
  }
  return value;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n...[truncated ${text.length - max} chars]`;
}

const SNAPSHOT_EXPR = `(() => {
  const cssEscape = (value) => (window.CSS && CSS.escape) ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  const unique = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch { return false; } };
  const cssPath = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) {
      const sel = '#' + cssEscape(el.id);
      if (unique(sel)) return sel;
    }
    const tag = el.tagName.toLowerCase();
    const name = el.getAttribute('name');
    if (name) {
      const sel = tag + '[name=' + JSON.stringify(name) + ']';
      if (unique(sel)) return sel;
    }
    const aria = el.getAttribute('aria-label');
    if (aria) {
      const sel = tag + '[aria-label=' + JSON.stringify(aria) + ']';
      if (unique(sel)) return sel;
    }
    const parts = [];
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && node !== document.documentElement && depth < 7) {
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      const candidate = parts.join(' > ');
      if (unique(candidate)) return candidate;
      node = parent;
      depth += 1;
    }
    return parts.join(' > ');
  };
  const isVisible = (el) => {
    if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'file') return true;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const labelOf = (el) => {
    let label = '';
    if (el.labels && el.labels.length) label = Array.from(el.labels).map((l) => l.innerText || '').join(' ');
    if (!label) label = el.getAttribute('aria-label') || '';
    if (!label) label = el.getAttribute('placeholder') || '';
    if (!label) label = el.getAttribute('title') || '';
    if (!label) label = (el.innerText || '').trim();
    if (!label && el.tagName === 'INPUT') label = el.value || '';
    if (!label) label = el.getAttribute('alt') || '';
    return String(label).replace(/\\s+/g, ' ').trim().slice(0, 90);
  };
  const nodes = Array.from(document.querySelectorAll(
    'a[href],button,input,select,textarea,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="combobox"],[role="option"],[contenteditable="true"]'
  ));
  const elements = [];
  for (const el of nodes) {
    if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') continue;
    if (!isVisible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const entry = {
      tag,
      type,
      label: labelOf(el),
      selector: cssPath(el),
      name: el.getAttribute('name') || '',
      id: el.id || '',
      required: Boolean(el.required || el.getAttribute('aria-required') === 'true'),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
    };
    if (tag === 'input' || tag === 'textarea') {
      const value = tag === 'input' ? (el.value || '') : (el.value || '');
      entry.value = String(value).slice(0, 80);
      entry.checked = Boolean(el.checked);
    }
    if (tag === 'select') {
      entry.options = Array.from(el.options).filter((o) => !o.disabled).slice(0, 12).map((o) => (o.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 50));
    }
    if (tag === 'a') entry.href = String(el.getAttribute('href') || '').slice(0, 160);
    if (tag === 'input' && type === 'file') entry.accept = el.getAttribute('accept') || '';
    elements.push(entry);
    if (elements.length >= ${MAX_SNAPSHOT_ELEMENTS}) break;
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, ${MAX_SNAPSHOT_TEXT});
  return JSON.stringify({ url: location.href, title: document.title, elements, text, frameSelector: '' });
})()`;

type SnapshotElement = {
  tag: string;
  type: string;
  label: string;
  selector: string;
  name: string;
  id: string;
  required: boolean;
  disabled: boolean;
  value?: string;
  checked?: boolean;
  options?: string[];
  href?: string;
  accept?: string;
};

type SnapshotResult = {
  url: string;
  title: string;
  elements: SnapshotElement[];
  text: string;
};

function formatElement(element: SnapshotElement): string {
  const bits: string[] = [];
  const kind = element.tag === "input" && element.type ? `${element.tag}[${element.type}]` : element.tag;
  bits.push(`- <${kind}> ${element.label ? JSON.stringify(element.label) : "(no label)"} selector=${JSON.stringify(element.selector)}`);
  if (element.name) bits.push(`name=${JSON.stringify(element.name)}`);
  if (element.id) bits.push(`id=${JSON.stringify(element.id)}`);
  if (element.required) bits.push("required");
  if (element.disabled) bits.push("disabled");
  if (element.value) bits.push(`value=${JSON.stringify(element.value)}`);
  if (element.checked !== undefined && (element.tag === "input" || element.tag === "textarea")) bits.push(`checked=${element.checked}`);
  if (element.href) bits.push(`href=${JSON.stringify(element.href)}`);
  if (element.accept) bits.push(`accept=${JSON.stringify(element.accept)}`);
  if (element.options && element.options.length > 0) bits.push(`options=[${element.options.join(" | ")}]`);
  return bits.join(" ");
}

function sanitizeFilename(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 40) || "page";
}

export type BrowserToolboxOptions = {
  browser: BrowserSession;
  allowedUploadPaths: string[];
  screenshotDir: string;
  trace?: (line: string) => void;
  redactor?: Redactor;
};

/**
 * Implementation of the browser tools exposed to the LLM. Uploads are limited
 * to the prepared CV/attachment paths; arbitrary local files are refused.
 */
export class BrowserToolbox implements BrowserActions {
  private readonly allowedUploadPaths: Set<string>;
  private readonly redactor: Redactor;
  private readonly trace: (line: string) => void;

  constructor(private readonly options: BrowserToolboxOptions) {
    this.allowedUploadPaths = new Set(options.allowedUploadPaths.map((item) => path.resolve(item)));
    this.redactor = options.redactor ?? createRedactor();
    this.trace = options.trace ?? (() => undefined);
  }

  definitions(): ToolDefinition[] {
    const frameSchema = {
      type: "array",
      items: { type: "string" },
      description: "iframe selector chain, outermost first, as shown by browser_snapshot; omit for the main page.",
    };
    return [
      {
        type: "function",
        function: {
          name: "browser_snapshot",
          description:
            "Read the current page: URL, title, visible interactive elements with CSS selectors/labels, and a short page text excerpt. Call this before acting. Optional frame limits it to that iframe.",
          parameters: { type: "object", additionalProperties: false, properties: { frame: frameSchema } },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_navigate",
          description: "Navigate the page to an http(s) URL.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["url"],
            properties: { url: { type: "string", description: "Absolute http(s) URL." } },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_click",
          description: "Click the first element matching a CSS selector. Do not click final submit/send controls; report them in finish_form.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["selector"],
            properties: { selector: { type: "string" }, frame: frameSchema },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_type",
          description: "Type text into an input/textarea/contenteditable identified by a CSS selector, replacing existing content.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["selector", "text"],
            properties: {
              selector: { type: "string" },
              text: { type: "string" },
              clear: { type: "boolean", description: "Clear existing content first (default true)." },
              press_enter: { type: "boolean", description: "Press Enter after typing." },
              frame: frameSchema,
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_select",
          description: "Choose an option in a native <select> by value or visible label.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["selector"],
            properties: {
              selector: { type: "string" },
              value: { type: "string" },
              label: { type: "string" },
              frame: frameSchema,
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_upload_files",
          description: "Upload the prepared CV file to a file input. Only the provided CV path is allowed; omit path to use it.",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              selector: { type: "string", description: "CSS selector of the input[type=file]; default first file input." },
              path: { type: "string", description: "Must equal the prepared CV path given in the brief." },
              frame: frameSchema,
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_press_key",
          description: "Press a keyboard key (e.g. Enter, ArrowDown, Tab) on the page or a focused selector.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["key"],
            properties: { key: { type: "string" }, selector: { type: "string" }, frame: frameSchema },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_evaluate",
          description: "Run a JavaScript expression in the page/frame and return its result (JSON/text, truncated). Use for reading the DOM or scrollIntoView; do not bypass clicks with script.",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["expression"],
            properties: { expression: { type: "string" }, frame: frameSchema },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_read_text",
          description: "Read visible text of the page or of a selector.",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              selector: { type: "string" },
              max_chars: { type: "number" },
              frame: frameSchema,
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_read_html",
          description: "Read HTML of the page or of a selector (truncated).",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              selector: { type: "string" },
              max_chars: { type: "number" },
              frame: frameSchema,
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_scroll",
          description: "Scroll the page or bring a selector into view.",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              selector: { type: "string" },
              direction: { type: "string", enum: ["up", "down"] },
              amount: { type: "number" },
              frame: frameSchema,
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_wait",
          description: "Wait briefly for the page to finish loading (100-5000 ms).",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["ms"],
            properties: { ms: { type: "number" } },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "browser_screenshot",
          description: "Save a screenshot of the current page to the proofs folder and return its path.",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: { name: { type: "string" } },
          },
        },
      },
    ];
  }

  private page(): Page {
    return this.options.browser.page;
  }

  private async resolveFrame(chain?: string[]): Promise<Frame> {
    const page = this.page();
    let frame = page.mainFrame();
    if (!chain || chain.length === 0) return frame;
    for (const selector of chain) {
      const handle = await frame.$(selector);
      if (!handle) throw new AgentError("FRAME_NOT_FOUND", `iframe not found: ${selector}`);
      const child = await handle.contentFrame();
      await handle.dispose().catch(() => undefined);
      if (!child) throw new AgentError("FRAME_NOT_FOUND", `iframe has no accessible frame: ${selector}`);
      frame = child;
    }
    return frame;
  }

  private async locator(selector: string, frame?: string[]): Promise<Locator> {
    const target = await this.resolveFrame(frame);
    if (selector.includes(">>")) {
      const parts = selector.split(">>").map((part) => part.trim()).filter(Boolean);
      let current: Locator | Frame = target;
      for (const part of parts) {
        current = current.locator(part).first();
      }
      return current as Locator;
    }
    return target.locator(selector).first();
  }

  private async frameChains(page: Page): Promise<Array<{ frame: Frame; chain: string[] }>> {
    const result: Array<{ frame: Frame; chain: string[] }> = [{ frame: page.mainFrame(), chain: [] }];
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      const chain: string[] = [];
      let current: Frame | null = frame;
      let ok = true;
      while (current && current !== page.mainFrame()) {
        const parent = current.parentFrame();
        if (!parent) {
          ok = false;
          break;
        }
        let handle;
        try {
          handle = await current.frameElement();
        } catch {
          ok = false;
          break;
        }
        if (!handle) {
          ok = false;
          break;
        }
        const selector = await handle
          .evaluate((element) => {
            const el = element as unknown as Element;
            if (el.id) return `#${CSS.escape(el.id)}`;
            const name = el.getAttribute("name");
            if (name) return `iframe[name=${JSON.stringify(name)}]`;
            const src = el.getAttribute("src");
            if (src) return `iframe[src=${JSON.stringify(src)}]`;
            return "iframe";
          })
          .catch(() => "");
        await handle.dispose().catch(() => undefined);
        if (!selector) {
          ok = false;
          break;
        }
        chain.unshift(selector);
        current = parent;
      }
      if (ok) result.push({ frame, chain });
      if (result.length >= 5) break;
    }
    return result;
  }

  private async snapshot(onlyFrame?: string[]): Promise<string> {
    const page = this.page();
    const frames = onlyFrame ? [{ frame: await this.resolveFrame(onlyFrame), chain: onlyFrame }] : await this.frameChains(page);
    const sections: string[] = [];
    let mainTitle = "";
    for (const { frame, chain } of frames) {
      let raw: string;
      try {
        raw = await frame.evaluate(SNAPSHOT_EXPR);
      } catch (error) {
        sections.push(`Frame [${chain.join(" >> ") || "main"}] unreadable: ${(error as Error).message.slice(0, 120)}`);
        continue;
      }
      let snapshot: SnapshotResult;
      try {
        snapshot = JSON.parse(raw) as SnapshotResult;
      } catch {
        continue;
      }
      if (chain.length === 0) mainTitle = snapshot.title;
      if (chain.length > 0 && snapshot.elements.length === 0) continue;
      const frameName = chain.length === 0 ? "main" : `frame chain=${JSON.stringify(chain)}`;
      const lines = snapshot.elements.map(formatElement);
      sections.push(
        [
          `### Frame: ${frameName} (${snapshot.url})`,
          lines.length > 0 ? lines.join("\n") : "(no visible interactive elements)",
          `Page text (excerpt): ${snapshot.text}`,
        ].join("\n"),
      );
    }
    const url = page.url();
    const title = mainTitle || (await page.title().catch(() => ""));
    return truncate(`URL: ${url}\nTitle: ${title}\n\n${sections.join("\n\n")}`, MAX_TOOL_TEXT);
  }

  async execute(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const safeArgs = { ...args };
    if (name === "browser_type" && typeof safeArgs.text === "string") {
      safeArgs.text = `<${safeArgs.text.length} chars>`;
    }
    this.trace(`-> ${name} ${this.redactor(JSON.stringify(safeArgs).slice(0, 300))}`);
    const result = await this.executeInner(name, args);
    const preview = result.text.replace(/\s+/g, " ").slice(0, 250);
    this.trace(`<- ${result.isError ? "ERROR " : ""}${this.redactor(preview)}`);
    return result;
  }

  private async executeInner(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      switch (name) {
        case "browser_snapshot": {
          const frame = frameArg(args);
          return { text: await this.snapshot(frame) };
        }
        case "browser_navigate": {
          const url = asString(args.url, "url");
          const result = await this.options.browser.goto(url);
          return { text: `Navigated: ${result.url} (status ${result.status ?? "unknown"}) title=${JSON.stringify(result.title)}` };
        }
        case "browser_click": {
          const selector = asString(args.selector, "selector");
          const frame = frameArg(args);
          const loc = await this.locator(selector, frame);
          await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
          await loc.click({ timeout: 6000 });
          await this.page().waitForTimeout(500);
          return {
            text: `Clicked ${selector}. Current URL: ${this.page().url()} title=${JSON.stringify(await this.page().title().catch(() => ""))}`,
          };
        }
        case "browser_type": {
          const selector = asString(args.selector, "selector");
          const text = typeof args.text === "string" ? args.text : asString(args.text, "text");
          const clear = args.clear !== false;
          const frame = frameArg(args);
          const loc = await this.locator(selector, frame);
          await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
          if (clear) {
            await loc.fill(text, { timeout: 6000 });
          } else {
            await loc.click({ timeout: 4000 });
            await loc.pressSequentially(text, { timeout: 20_000 });
          }
          if (args.press_enter === true) await loc.press("Enter");
          const readback = await loc
            .evaluate((element) => {
              if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value;
              return element.textContent ?? "";
            })
            .catch(() => "");
          return {
            text: `Typed ${text.length} chars into ${selector}.${args.press_enter === true ? " Pressed Enter." : ""} Field now holds: ${JSON.stringify(String(readback).slice(0, 80))}`,
          };
        }
        case "browser_select": {
          const selector = asString(args.selector, "selector");
          const frame = frameArg(args);
          const loc = await this.locator(selector, frame);
          const options: { value?: string; label?: string } = {};
          if (typeof args.value === "string") options.value = args.value;
          if (typeof args.label === "string") options.label = args.label;
          if (options.value === undefined && options.label === undefined) {
            return { text: "browser_select needs either value or label.", isError: true };
          }
          try {
            await loc.selectOption(options, { timeout: 5000 });
          } catch (error) {
            return {
              text: `Could not select in ${selector}: ${(error as Error).message.split("\n")[0]}. If this is a custom dropdown, open it with browser_click and choose an option instead.`,
              isError: true,
            };
          }
          const selected = await loc.evaluate((element) => {
            if (element instanceof HTMLSelectElement) return element.options[element.selectedIndex]?.text ?? "";
            return "";
          });
          return { text: `Selected ${JSON.stringify(selected)} in ${selector}.` };
        }
        case "browser_upload_files": {
          if (this.allowedUploadPaths.size === 0) {
            return { text: "No CV file is prepared for upload.", isError: true };
          }
          const requested = typeof args.path === "string" && args.path.trim() ? path.resolve(args.path) : [...this.allowedUploadPaths][0]!;
          if (!this.allowedUploadPaths.has(requested)) {
            return {
              text: "Refused: browser_upload_files may only upload the prepared CV file. Do not pass other paths.",
              isError: true,
            };
          }
          const frame = frameArg(args);
          const selector =
            typeof args.selector === "string" && args.selector.trim()
              ? args.selector.trim()
              : 'input[type="file"]';
          const loc = await this.locator(selector, frame);
          await loc.setInputFiles(requested, { timeout: 5000 });
          await this.page().waitForTimeout(700);
          const count = await loc
            .evaluate((element) => {
              if (element instanceof HTMLInputElement) return element.files?.length ?? 0;
              return 0;
            })
            .catch(() => 0);
          return {
            text: `Uploaded ${path.basename(requested)} to ${selector}. File input now holds ${count} file(s).`,
          };
        }
        case "browser_press_key": {
          const key = asString(args.key, "key");
          if (key.length > 30) return { text: "Key name is too long.", isError: true };
          const frame = frameArg(args);
          if (typeof args.selector === "string" && args.selector.trim()) {
            const loc = await this.locator(args.selector.trim(), frame);
            await loc.focus({ timeout: 4000 });
          }
          await this.page().keyboard.press(key);
          await this.page().waitForTimeout(200);
          return { text: `Pressed ${key}.` };
        }
        case "browser_evaluate": {
          const expression = asString(args.expression, "expression");
          const frame = frameArg(args);
          const target = await this.resolveFrame(frame);
          const value = await target.evaluate(expression);
          const rendered = typeof value === "string" ? value : JSON.stringify(value);
          return { text: truncate(rendered ?? "undefined", 8000) };
        }
        case "browser_read_text": {
          const frame = frameArg(args);
          const target = await this.resolveFrame(frame);
          const selector = typeof args.selector === "string" && args.selector.trim() ? args.selector.trim() : "body";
          const text = await target
            .locator(selector)
            .first()
            .innerText({ timeout: 4000 });
          const maxChars = Math.min(12_000, Math.max(200, Number(args.max_chars) || 6000));
          return { text: truncate(text, maxChars) };
        }
        case "browser_read_html": {
          const frame = frameArg(args);
          const target = await this.resolveFrame(frame);
          const selector = typeof args.selector === "string" && args.selector.trim() ? args.selector.trim() : "body";
          const html = await target
            .locator(selector)
            .first()
            .evaluate((element) => element.outerHTML);
          const maxChars = Math.min(8000, Math.max(200, Number(args.max_chars) || 5000));
          return { text: truncate(html, maxChars) };
        }
        case "browser_scroll": {
          const frame = frameArg(args);
          if (typeof args.selector === "string" && args.selector.trim()) {
            const loc = await this.locator(args.selector.trim(), frame);
            await loc.scrollIntoViewIfNeeded({ timeout: 4000 });
            return { text: `Scrolled ${args.selector.trim()} into view.` };
          }
          const amount = Math.min(3000, Math.max(50, Number(args.amount) || 600));
          const direction = args.direction === "up" ? -1 : 1;
          const target = await this.resolveFrame(frame);
          const y = await target.evaluate((delta) => {
            window.scrollBy(0, delta);
            return window.scrollY;
          }, direction * amount);
          return { text: `Scrolled page; scrollY=${y}.` };
        }
        case "browser_wait": {
          const ms = Math.min(5000, Math.max(100, Number(args.ms) || 500));
          const { promise, resolve } = Promise.withResolvers<void>();
          setTimeout(resolve, ms);
          await promise;
          return { text: `Waited ${ms} ms.` };
        }
        case "browser_screenshot": {
          const name = typeof args.name === "string" ? sanitizeFilename(args.name) : "page";
          const targetPath = path.join(this.options.screenshotDir, `shot-${Date.now()}-${name}.png`);
          if (!path.resolve(targetPath).startsWith(path.resolve(this.options.screenshotDir))) {
            return { text: "Invalid screenshot path.", isError: true };
          }
          await this.options.browser.screenshot(targetPath);
          return { text: `Screenshot saved: ${targetPath} (URL: ${this.page().url()})` };
        }
        default:
          return { text: `Unknown browser tool: ${name}`, isError: true };
      }
    } catch (error) {
      const message = (error as Error).message.split("\n")[0] ?? String(error);
      return { text: `Error: ${message}`, isError: true };
    }
  }

  async navigate(url: string): Promise<{ status: number | null; url: string; title: string }> {
    return this.options.browser.goto(url);
  }

  async preview(): Promise<PageState> {
    const page = this.page();
    let text = "";
    try {
      text = await page.locator("body").innerText({ timeout: 4000 });
    } catch {
      text = "";
    }
    return { url: page.url(), title: await page.title().catch(() => ""), text: truncate(text, 8000) };
  }

  async hasPasswordField(): Promise<boolean> {
    try {
      return (await this.page().locator('input[type="password"]:visible').count()) > 0;
    } catch {
      return false;
    }
  }

  async screenshot(targetPath: string): Promise<void> {
    await this.options.browser.screenshot(targetPath);
  }

  async pageState(submitFrame?: string[]): Promise<PageState> {
    const page = this.page();
    let text = "";
    try {
      text = await page.locator("body").innerText({ timeout: 4000 });
    } catch {
      text = await page.evaluate(() => (document.body ? document.body.innerText : "")).catch(() => "");
    }
    if (submitFrame && submitFrame.length > 0) {
      try {
        const frame = await this.resolveFrame(submitFrame);
        const frameText = await frame.locator("body").innerText({ timeout: 2000 }).catch(() => "");
        if (frameText && frameText.slice(0, 2000) !== text.slice(0, 2000)) {
          text += `\n\n[submit frame text]\n${frameText}`;
        }
      } catch {
        // A frame that disappeared after submit leaves the top page text.
      }
    }
    return {
      url: page.url(),
      title: await page.title().catch(() => ""),
      text: truncate(text, 8000),
    };
  }

  async invalidFields(frame?: string[]): Promise<string> {
    try {
      const target = await this.resolveFrame(frame);
      const fields = await target.evaluate(() =>
        Array.from(document.querySelectorAll(":invalid"))
          .filter((element) => !["FORM", "FIELDSET"].includes(element.tagName))
          .slice(0, 8)
          .map((element) => {
            const el = element as HTMLInputElement;
            const label =
              (el.labels && el.labels[0] && el.labels[0].innerText) ||
              el.getAttribute("aria-label") ||
              el.placeholder ||
              el.name ||
              el.id;
            const name = String(label).replace(/\u2731/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
            return `${name} (${String(el.validationMessage).replace(/\s+/g, " ").trim().slice(0, 80)})`;
          }),
      );
      return fields.join("; ");
    } catch {
      return "";
    }
  }

  async countMatches(selector: string, frame?: string[]): Promise<number> {
    try {
      const target = await this.resolveFrame(frame);
      const count = await target.evaluate((sel) => {
        try {
          return document.querySelectorAll(sel).length;
        } catch {
          return 0;
        }
      }, selector);
      return typeof count === "number" ? count : 0;
    } catch {
      return 0;
    }
  }

  async clickTrial(selector: string, frame?: string[]): Promise<{ ok: boolean; error?: string }> {
    try {
      const loc = await this.locator(selector, frame);
      await loc.waitFor({ state: "visible", timeout: 5000 });
      await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
      await loc.click({ trial: true, timeout: 5000 });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message.split("\n")[0] ?? String(error) };
    }
  }

  async click(selector: string, frame?: string[]): Promise<{ clicked: boolean; mayHaveClicked: boolean; error?: string }> {
    try {
      const loc = await this.locator(selector, frame);
      await loc.click({ timeout: 8000 });
      return { clicked: true, mayHaveClicked: true };
    } catch (error) {
      return {
        clicked: false,
        mayHaveClicked: true,
        error: (error as Error).message.split("\n")[0] ?? String(error),
      };
    }
  }

  async close(): Promise<void> {
    await this.options.browser.close();
  }
}
