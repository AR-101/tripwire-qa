// Browser tools (Playwright). One session per agent: video and trace always on,
// every request the page makes is checked against the allowlist and production rules,
// and every connection the browser opens goes through Tripwire's network guard (egress.ts).
import { appendFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { z } from "zod";
import type { Browser, BrowserContext, Dialog, Locator, Page } from "playwright";
import type { Env } from "../config.ts";
import { BlockedError, type Guard, type KillSwitch, type RateLimiter } from "../safety.ts";
import { defineTool, type ToolContext } from "./registry.ts";
import { layoutCheck, type LayoutResult } from "./layout.ts";
import { startEgressProxy, type EgressProxy } from "./egress.ts";

export type BrowserName = "chromium" | "firefox" | "webkit";

const NETWORK_PROFILES = {
  normal: { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
  "slow-3g": { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 },
  "fast-3g": { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
  "high-latency": { offline: false, latency: 1500, downloadThroughput: -1, uploadThroughput: -1 },
  offline: { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
} as const;
export type NetworkProfile = keyof typeof NETWORK_PROFILES;

/** A free TCP port on 127.0.0.1, picked by the OS. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const p = (srv.address() as { port: number }).port; srv.close(() => resolve(p)); });
  });
}

/** Chromium flag that makes every hostname outside the allowlist fail to resolve. */
export function hostResolverRules(origins: string[]) {
  const hosts = [...new Set(origins.map((o) => new URL(o).hostname))];
  return `--host-resolver-rules=MAP * ~NOTFOUND, ${hosts.map((h) => `EXCLUDE ${h}`).join(", ")}`;
}

// ---------- browser engines ----------

export const ENGINES: BrowserName[] = ["chromium", "firefox", "webkit"];

/** Which Playwright engines are installed on this machine (no download, no launch). */
export async function browserEngines(): Promise<Record<BrowserName, boolean>> {
  const pw = await import("playwright");
  const out = {} as Record<BrowserName, boolean>;
  for (const n of ENGINES) { try { out[n] = existsSync(pw[n].executablePath()); } catch { out[n] = false; } }
  return out;
}

/**
 * Where an engine's program really is on disk, when that differs from the path Playwright reports.
 * Inside a packaged Windows app (MSIX, for example the Claude desktop app), files written under
 * AppData\Local really live in the app's own folder. Windows then looks for Firefox's mozglue.dll
 * at the reported path, finds nothing and refuses to start it, so Firefox has to start from here.
 */
function realExecutable(exe: string): string | undefined {
  try { const real = realpathSync.native(exe); return real !== exe ? real : undefined; } catch { return undefined; }
}

/** The command a user runs to add engines, using the Playwright version Tripwire is pinned to. */
export const installHint = (names: string[]) => `pnpm tripwire browsers install ${names.join(" ")}`;

/** Runs the pinned Playwright CLI to download engines. Only ever started by the user (tripwire browsers install). */
export function installBrowsers(names: string[], extra: string[] = []): Promise<number> {
  const req = createRequire(import.meta.url);
  const cli = join(dirname(req.resolve("playwright/package.json")), "cli.js");
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [cli, "install", ...names, ...extra], { stdio: "inherit" });
    p.on("exit", (code) => resolve(code ?? 1));
    p.on("error", reject);
  });
}

// ---------- dialogs ----------

export type DialogChoice = "accept" | "dismiss";
export interface DialogEntry { type: string; message: string; url: string; handled: "accepted" | "dismissed"; promptText?: string; blocked?: string }

/** What the agent is told about dialogs an action opened. */
export function describeDialogs(list: DialogEntry[]): string[] {
  return list.map((d) => {
    const what = `A ${d.type} dialog opened on ${d.url}: "${d.message}".`;
    if (d.blocked) return `${what} It was dismissed: ${d.blocked}.`;
    if (d.handled === "accepted") return `${what} It was accepted${d.promptText !== undefined ? ` with the text "${d.promptText}"` : ""}.`;
    if (d.type === "alert") return `${what} It was closed with OK.`;
    return `${what} It was dismissed (the default, like pressing Cancel), so the page was told no and probably did not go ahead. If going ahead is the step under test, repeat the action with dialog: "accept".`;
  });
}

interface ConsoleEntry { type: string; text: string; url: string }
interface NetEntry { method: string; url: string; status?: number; ms?: number; failure?: string; blocked?: string }

export class BrowserSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private egress?: EgressProxy;
  page?: Page;
  env: Env = "staging";
  name: BrowserName = "chromium";
  viewport = "1440x900";
  console: ConsoleEntry[] = [];
  network: NetEntry[] = [];
  dialogs: DialogEntry[] = [];
  private unreportedDialogs: DialogEntry[] = [];
  private dialogChoice?: { choice: DialogChoice; promptText?: string };
  private unregister?: () => void;
  /** The open session's video file (run-relative) and when it started recording. */
  private session?: { file?: string; startedAt: string; browser: BrowserName; viewport: string };
  private shots = 0;
  /**
   * Recon with REA only: Chromium also listens for DevTools on a free port on 127.0.0.1, so REA can
   * inspect the page this session has open. Set before open(). Never a fixed port (another browser
   * on the machine may own it), and tools/rea.ts checks the target is this session's own page.
   */
  devtools = false;
  devtoolsPort?: number;
  /**
   * A tester card's persona (arena/deck.ts). Set before open(). Each field changes the real
   * browser: the screen size, touch, locale, reduced motion, theme and network speed. A
   * keyboard-only persona is also refused the mouse (browser.click, browser.hover).
   */
  profile?: { viewport?: string; touch?: boolean; locale?: string; reducedMotion?: boolean; network?: "normal" | "fast-3g" | "slow-3g" | "high-latency"; colorScheme?: "light" | "dark"; keyboardOnly?: boolean };
  private readonly agentId: string;
  private readonly runDir: string;
  private readonly guard: Guard;
  private readonly rate: RateLimiter;
  private readonly kill: KillSwitch;

  constructor(opts: { agentId: string; runDir: string; guard: Guard; rate: RateLimiter; kill: KillSwitch }) {
    this.agentId = opts.agentId; this.runDir = opts.runDir; this.guard = opts.guard; this.rate = opts.rate; this.kill = opts.kill;
  }

  get evidenceDir() { return join(this.runDir, "evidence"); }

  async open(url: string, name: BrowserName = "chromium", viewport = "1440x900") {
    this.kill.check();
    this.env = this.guard.url(url);
    await this.close();
    const pw = await import("playwright");
    // A persona is its device: its screen size wins over whatever the agent asked for.
    viewport = this.profile?.viewport ?? viewport;
    const [width, height] = viewport.split("x").map(Number);
    if (!width || !height) throw new Error(`viewport must look like 1440x900, got "${viewport}"`);
    let executablePath: string | undefined;
    if (name !== "chromium") {
      // Fail fast and plainly when an engine was never downloaded, instead of a launch stack trace.
      let installed = false;
      try { const exe = pw[name].executablePath(); installed = existsSync(exe); if (installed) executablePath = realExecutable(exe); } catch {}
      if (!installed) {
        const have = await browserEngines();
        const ok = ENGINES.filter((e) => have[e]);
        throw new Error(`${name} is not installed on this machine, so it cannot be tested here. Record ${name} as Not run in your coverage and carry on with ${ok.join(", ") || "the installed engines"}. To add it, the user runs: ${installHint([name])}`);
      }
    }
    const origins = this.guard.cfg.targets.map((t) => t.url);
    // All of the browser's traffic leaves through the network guard, so workers and service workers
    // are held to the allowlist too (context.route below cannot see their WebSockets).
    const egress = await startEgressProxy((u) => this.guard.isAllowed(u), (what, kind) => {
      this.network.push({ method: kind === "tunnel" ? "CONNECT" : "GET", url: what, blocked: "outside the allowlist (stopped by Tripwire's network guard)" });
    });
    try {
      const devtoolsPort = this.devtools && name === "chromium" ? await freePort() : undefined;
      this.browser = await pw[name].launch({
        headless: !process.env.TRIPWIRE_HEADED,
        proxy: { server: egress.server },
        ...(name === "chromium" ? { args: [hostResolverRules(origins), ...(devtoolsPort ? [`--remote-debugging-port=${devtoolsPort}`, "--remote-debugging-address=127.0.0.1"] : [])] } : {}),
        ...(executablePath ? { executablePath } : {}),
      });
      this.egress = egress;
      this.devtoolsPort = devtoolsPort;
    } catch (e) {
      await egress.close();
      throw new Error(`could not start ${name} on this machine (${(e as Error).message.split("\n")[0]}). Record ${name} as Not run in your coverage and carry on with the other engines. If it was never downloaded, the user runs: ${installHint([name])}`);
    }
    const videoDir = join(this.evidenceDir, "videos", this.agentId);
    mkdirSync(videoDir, { recursive: true });
    this.context = await this.browser.newContext({
      viewport: { width, height },
      recordVideo: { dir: videoDir, size: { width, height } },
      ...(this.profile?.touch ? { hasTouch: true } : {}),
      ...(this.profile?.locale ? { locale: this.profile.locale } : {}),
      ...(this.profile?.reducedMotion ? { reducedMotion: "reduce" as const } : {}),
      ...(this.profile?.colorScheme ? { colorScheme: this.profile.colorScheme } : {}),
      // Outside Chromium, requests a service worker makes skip context.route, so the allowlist could not hold.
      ...(name !== "chromium" ? { serviceWorkers: "block" as const } : {}),
    });
    await this.context.tracing.start({ screenshots: true, snapshots: true });
    this.unregister = this.kill.register(() => this.close());
    this.name = name; this.viewport = viewport; this.console = []; this.network = []; this.dialogs = []; this.unreportedDialogs = [];

    await this.context.route("**/*", async (route) => {
      const req = route.request();
      const verdict = this.guard.request(req.url(), req.method());
      if (!verdict.ok) { this.network.push({ method: req.method(), url: req.url(), blocked: verdict.reason }); return route.abort("blockedbyclient"); }
      if (req.isNavigationRequest() || req.resourceType() === "fetch" || req.resourceType() === "xhr") {
        await this.rate.take(req.url(), this.guard.ratePerSecond(this.env)).catch(() => {});
      }
      return route.continue();
    });
    // context.route never sees WebSockets, so they get the same allowlist check here.
    await this.context.routeWebSocket(/.*/, (ws) => {
      const verdict = this.guard.request(ws.url().replace(/^ws(s?):/i, "http$1:"), "GET");
      if (!verdict.ok) {
        this.network.push({ method: "WEBSOCKET", url: ws.url(), blocked: verdict.reason });
        return ws.close({ code: 1008, reason: "blocked by Tripwire: outside the allowlist" });
      }
      ws.connectToServer();
    });
    const page = await this.context.newPage();
    // A persona on a slow connection starts slow. Throttling is a Chromium feature; other engines stay at full speed.
    const net = this.profile?.network;
    if (net && net !== "normal" && name === "chromium") {
      const cdp = await this.context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", NETWORK_PROFILES[net]);
    }
    // The video starts with the page. Note when, so a bug's clip can later be cut from the right second.
    const video = await page.video()?.path().catch(() => undefined);
    this.session = { file: video ? relative(this.runDir, video).split(sep).join("/") : undefined, startedAt: new Date().toISOString(), browser: name, viewport };
    appendFileSync(join(videoDir, "sessions.jsonl"), JSON.stringify({ event: "open", ...this.session }) + "\n");
    const started = new WeakMap<object, number>();
    page.on("console", (m) => { if (["error", "warning"].includes(m.type())) this.console.push({ type: m.type(), text: m.text().slice(0, 500), url: page.url() }); });
    page.on("pageerror", (e) => this.console.push({ type: "pageerror", text: e.message.slice(0, 500), url: page.url() }));
    page.on("request", (r) => started.set(r, Date.now()));
    page.on("requestfinished", async (r) => {
      const res = await r.response().catch(() => null);
      this.network.push({ method: r.method(), url: r.url(), status: res?.status(), ms: Date.now() - (started.get(r) ?? Date.now()) });
    });
    page.on("requestfailed", (r) => { if (!this.network.some((n) => n.url === r.url() && n.blocked)) this.network.push({ method: r.method(), url: r.url(), failure: r.failure()?.errorText }); });
    // With a listener, Playwright no longer auto-dismisses dialogs, so every dialog must be handled here.
    page.on("dialog", (d) => { void this.onDialog(d, page); });
    this.page = page;
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    return { url: page.url(), status: res?.status(), title: await page.title(), browser: name, viewport, env: this.env };
  }

  private async onDialog(d: Dialog, page: Page) {
    const want = this.dialogChoice;
    const type = d.type();
    const entry: DialogEntry = { type, message: d.message().slice(0, 300), url: page.url(), handled: "dismissed" };
    let accept = want?.choice === "accept";
    let env = this.env;
    try { env = this.guard.url(page.url()); } catch {}
    if (accept && env === "production" && (type === "confirm" || type === "prompt")) {
      // A confirm or prompt usually guards an action with consequences: never say yes on production.
      accept = false;
      entry.blocked = `accepting a ${type} dialog is not allowed on production, because it usually confirms an action with consequences`;
    }
    if (accept) {
      entry.handled = "accepted";
      if (type === "prompt" && want?.promptText !== undefined) entry.promptText = want.promptText;
    }
    this.dialogs.push(entry);
    this.unreportedDialogs.push(entry);
    try {
      if (accept) await d.accept(type === "prompt" ? want?.promptText : undefined);
      else await d.dismiss();
    } catch { /* the page closed, or the dialog was already handled */ }
  }

  /** Runs an action with a choice for any dialog it opens. Without one, dialogs are dismissed, like pressing Cancel. */
  async withDialog<T>(choice: DialogChoice | undefined, promptText: string | undefined, fn: () => Promise<T>): Promise<T> {
    this.dialogChoice = choice ? { choice, promptText } : undefined;
    try { return await fn(); } finally { this.dialogChoice = undefined; }
  }

  /** Dialogs opened since the last call, for the tool output. */
  takeDialogs(): DialogEntry[] { return this.unreportedDialogs.splice(0); }
  takeDialogNotes(): string[] { return describeDialogs(this.takeDialogs()); }

  requirePage(): Page {
    this.kill.check();
    if (!this.page) throw new Error("no browser open. Call browser.open first.");
    return this.page;
  }

  async goto(url: string) {
    const page = this.requirePage();
    const abs = new URL(url, page.url()).href;
    this.guard.url(abs);
    const res = await page.goto(abs, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    return { url: page.url(), status: res?.status(), title: await page.title() };
  }

  async screenshot(label: string, fullPage = false) {
    const page = this.requirePage();
    mkdirSync(this.evidenceDir, { recursive: true });
    const safe = label.replace(/[^\w.-]+/g, "-").slice(0, 60) || `shot-${++this.shots}`;
    const rel = `evidence/${this.agentId}-${safe}.png`;
    await page.screenshot({ path: join(this.runDir, rel), fullPage });
    return rel;
  }

  async close() {
    if (!this.browser) return;
    const browser = this.browser, context = this.context, session = this.session;
    this.browser = undefined; this.context = undefined; this.page = undefined; this.session = undefined; this.devtoolsPort = undefined;
    this.unregister?.();
    try {
      if (context) {
        mkdirSync(this.evidenceDir, { recursive: true });
        await context.tracing.stop({ path: join(this.evidenceDir, `${this.agentId}-trace-${Date.now()}.zip`) }).catch(() => {});
        await context.close().catch(() => {});
        if (session?.file) {
          try { appendFileSync(join(this.evidenceDir, "videos", this.agentId, "sessions.jsonl"), JSON.stringify({ event: "close", file: session.file, endedAt: new Date().toISOString() }) + "\n"); } catch { /* the run folder is gone */ }
        }
      }
    } finally {
      await browser.close().catch(() => {});
      const egress = this.egress;
      this.egress = undefined;
      await egress?.close();
    }
  }

  isOpen() { return !!this.browser; }
}

// ---------- locators ----------

export const TargetSchema = z.object({
  role: z.string().optional().describe("ARIA role, e.g. button, link, textbox, checkbox, heading"),
  name: z.string().optional().describe("accessible name used with role"),
  label: z.string().optional().describe("form field label text"),
  text: z.string().optional().describe("visible text"),
  placeholder: z.string().optional(),
  testId: z.string().optional(),
  css: z.string().optional().describe("CSS selector, last resort"),
  exact: z.boolean().optional(),
  nth: z.number().int().min(0).optional().describe("pick the nth match (0-based) when several elements match"),
}).describe("How to find the element. Prefer role+name or label.");
export type Target = z.infer<typeof TargetSchema>;

export function locate(page: Page, t: Target): Locator {
  const exact = t.exact ?? false;
  let loc: Locator;
  if (t.role) loc = page.getByRole(t.role as Parameters<Page["getByRole"]>[0], t.name ? { name: t.name, exact } : {});
  else if (t.label) loc = page.getByLabel(t.label, { exact });
  else if (t.placeholder) loc = page.getByPlaceholder(t.placeholder, { exact });
  else if (t.testId) loc = page.getByTestId(t.testId);
  else if (t.text) loc = page.getByText(t.text, { exact });
  else if (t.css) loc = page.locator(t.css);
  else throw new Error("target needs one of role, label, placeholder, testId, text or css");
  return t.nth !== undefined ? loc.nth(t.nth) : loc;
}

async function accessibleName(loc: Locator, t: Target) {
  if (t.name) return t.name;
  return (await loc.first().evaluate((el) => (el.getAttribute("aria-label") || (el as HTMLInputElement).value || el.textContent || "").trim().slice(0, 120)).catch(() => "")) || t.text || t.label || "";
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  return { url: page.url(), title: await page.title() };
}

const ACTION_TIMEOUT = 8_000;
const s = (ctx: ToolContext) => ctx.browser;

/** Optional dialog handling for actions that can open confirm(), alert() or prompt(). */
const DialogOpts = {
  dialog: z.enum(["accept", "dismiss"]).optional().describe("if this action opens a confirm, alert or prompt dialog: accept or dismiss it. Default dismiss, like pressing Cancel"),
  promptText: z.string().optional().describe("text to enter when accepting a prompt() dialog"),
};

/**
 * Checked before acting, because Playwright scrolls clipped boxes in code and would hide the problem.
 * Returns a warning when a person could not reach the element at this viewport.
 */
async function reach(loc: Locator, viewport: string): Promise<string | undefined> {
  const r = await loc.first().evaluate(layoutCheck, undefined, { timeout: 2_000 }).catch(() => undefined) as LayoutResult | undefined;
  const issue = r?.issues[0];
  if (!issue) return undefined;
  return `A person could not do this at ${viewport}: ${issue.element} ${issue.detail}. Playwright still reached it by scrolling in code. If this control should be usable here, that is a layout bug: take a screenshot and run layout.check.`;
}

// ---------- tools ----------

export const browserTools = [
  defineTool({
    name: "browser.open",
    description: "Start a fresh browser on an allowed URL. Video and trace are recorded. Closes any browser this agent had open.",
    schema: z.object({
      url: z.string(),
      browser: z.enum(["chromium", "firefox", "webkit"]).default("chromium"),
      viewport: z.string().default("1440x900").describe("WIDTHxHEIGHT, e.g. 375x812"),
    }),
    run: (i, ctx) => s(ctx).open(i.url, i.browser, i.viewport),
  }),
  defineTool({
    name: "browser.goto",
    description: "Navigate the open page to another allowed URL or a path like /login.",
    schema: z.object({ url: z.string(), ...DialogOpts }),
    run: (i, ctx) => s(ctx).withDialog(i.dialog, i.promptText, () => s(ctx).goto(i.url)),
  }),
  defineTool({
    name: "browser.click",
    description: "Click an element. If the click opens a confirm() or prompt() dialog it is dismissed unless you pass dialog: \"accept\". On production targets, payment, delete and send actions are blocked, and confirm dialogs are never accepted.",
    schema: z.object({ target: TargetSchema, double: z.boolean().optional(), ...DialogOpts }),
    run: async (i, ctx) => {
      if (s(ctx).profile?.keyboardOnly) throw new Error("Your persona uses the keyboard only. Move with browser.press (Tab, Shift+Tab, Enter, Space, arrow keys) and type with browser.fill. If you cannot reach this control that way, that is your finding.");
      const page = s(ctx).requirePage();
      const loc = locate(page, i.target);
      ctx.guard.click(s(ctx).env, await accessibleName(loc, i.target));
      const warning = await reach(loc, s(ctx).viewport);
      return s(ctx).withDialog(i.dialog, i.promptText, async () => {
        if (i.double) await loc.dblclick({ timeout: ACTION_TIMEOUT }); else await loc.click({ timeout: ACTION_TIMEOUT });
        return { ...(await settle(page)), ...(warning ? { warning } : {}) };
      });
    },
  }),
  defineTool({
    name: "browser.fill",
    description: "Type into a field (replaces its value). For test-account passwords use {{account.<role>.password}}.",
    schema: z.object({ target: TargetSchema, value: z.string() }),
    run: async (i, ctx) => {
      const page = s(ctx).requirePage();
      const loc = locate(page, i.target);
      const warning = await reach(loc, s(ctx).viewport);
      await loc.fill(i.value, { timeout: ACTION_TIMEOUT });
      return { filled: true, ...(warning ? { warning } : {}) };
    },
  }),
  defineTool({
    name: "browser.select",
    description: "Choose an option in a <select> by its label or value.",
    schema: z.object({ target: TargetSchema, option: z.string(), ...DialogOpts }),
    run: async (i, ctx) => {
      const loc = locate(s(ctx).requirePage(), i.target);
      const warning = await reach(loc, s(ctx).viewport);
      return s(ctx).withDialog(i.dialog, i.promptText, async () => {
        const picked = await loc.selectOption({ label: i.option }, { timeout: ACTION_TIMEOUT }).catch(() => loc.selectOption(i.option, { timeout: ACTION_TIMEOUT }));
        return { selected: picked, ...(warning ? { warning } : {}) };
      });
    },
  }),
  defineTool({
    name: "browser.hover",
    description: "Hover over an element (menus, tooltips).",
    schema: z.object({ target: TargetSchema }),
    run: async (i, ctx) => {
      if (s(ctx).profile?.keyboardOnly) throw new Error("Your persona uses the keyboard only, so it cannot hover. Move focus with browser.press (Tab, Shift+Tab) instead."); await locate(s(ctx).requirePage(), i.target).hover({ timeout: ACTION_TIMEOUT }); return { hovered: true }; },
  }),
  defineTool({
    name: "browser.press",
    description: "Press a key or chord, e.g. Tab, Shift+Tab, Enter, Escape, ArrowDown. Without a target it goes to the focused element.",
    schema: z.object({ key: z.string(), target: TargetSchema.optional(), times: z.number().int().min(1).max(30).default(1), ...DialogOpts }),
    run: (i, ctx) => s(ctx).withDialog(i.dialog, i.promptText, async () => {
      const page = s(ctx).requirePage();
      if (i.key === "Enter" && s(ctx).env === "production") {
        // Enter submits the form: judge it by the form's submit button, like a click.
        const submit = await page.evaluate(() => {
          const f = document.activeElement?.closest("form");
          const b = f?.querySelector<HTMLElement>("button[type=submit], button:not([type]), input[type=submit]");
          return (b?.getAttribute("aria-label") || (b as HTMLInputElement | null)?.value || b?.textContent || "").trim();
        });
        if (submit) ctx.guard.click("production", submit);
      }
      for (let n = 0; n < i.times; n++) {
        if (i.target) await locate(page, i.target).press(i.key, { timeout: ACTION_TIMEOUT });
        else await page.keyboard.press(i.key);
      }
      const focus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60)}"` : "none";
      });
      return { ...(await settle(page)), focus };
    }),
  }),
  defineTool({
    name: "browser.scroll",
    description: "Scroll the page by pixels, or scroll an element into view.",
    schema: z.object({ target: TargetSchema.optional(), dy: z.number().default(600) }),
    run: async (i, ctx) => {
      const page = s(ctx).requirePage();
      if (i.target) await locate(page, i.target).scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT });
      else await page.mouse.wheel(0, i.dy);
      return { scrollY: await page.evaluate(() => window.scrollY) };
    },
  }),
  defineTool({
    name: "browser.snapshot",
    description: "The page's accessibility tree with its visible text. Use this to decide what to do next (cheaper than a screenshot).",
    schema: z.object({ target: TargetSchema.optional().describe("limit to one region") }),
    run: async (i, ctx) => {
      const page = s(ctx).requirePage();
      const root = i.target ? locate(page, i.target) : page.locator("body");
      const tree = await root.ariaSnapshot({ timeout: ACTION_TIMEOUT });
      return `url: ${page.url()}\ntitle: ${await page.title()}\nviewport: ${s(ctx).viewport} (${s(ctx).name})\n\n${tree}`;
    },
  }),
  defineTool({
    name: "browser.screenshot",
    description: "Save a screenshot as evidence. Returns the evidence path to cite in a finding.",
    schema: z.object({ label: z.string().describe("short kebab-case name, e.g. pay-double-submit"), fullPage: z.boolean().default(false) }),
    run: async (i, ctx) => ({ path: await s(ctx).screenshot(i.label, i.fullPage) }),
  }),
  defineTool({
    name: "browser.console",
    description: "Console errors, warnings and uncaught page errors since the browser opened.",
    schema: z.object({ save: z.string().optional().describe("save as evidence under this label") }),
    run: async (i, ctx) => {
      const entries = s(ctx).console;
      if (i.save) {
        const rel = `evidence/${ctx.agentId}-${i.save}.console.json`;
        mkdirSync(join(ctx.runDir, "evidence"), { recursive: true });
        writeFileSync(join(ctx.runDir, rel), JSON.stringify(entries, null, 2));
        return { saved: rel, count: entries.length, entries: entries.slice(-30) };
      }
      return { count: entries.length, entries: entries.slice(-30) };
    },
  }),
  defineTool({
    name: "browser.network",
    description: "Failed, blocked (allowlist) and slow requests since the browser opened.",
    schema: z.object({ slowMs: z.number().default(1500), save: z.string().optional() }),
    run: async (i, ctx) => {
      const all = s(ctx).network;
      const notable = all.filter((n) => n.blocked || n.failure || (n.status ?? 0) >= 400 || (n.ms ?? 0) >= i.slowMs);
      const out = { total: all.length, notable: notable.slice(-40) };
      if (i.save) {
        const rel = `evidence/${ctx.agentId}-${i.save}.network.json`;
        mkdirSync(join(ctx.runDir, "evidence"), { recursive: true });
        writeFileSync(join(ctx.runDir, rel), JSON.stringify(all, null, 2));
        return { saved: rel, ...out };
      }
      return out;
    },
  }),
  defineTool({
    name: "browser.setNetwork",
    description: "Simulate a network: normal, slow-3g, fast-3g, high-latency or offline. Throttling needs chromium; firefox and webkit support offline only.",
    schema: z.object({ profile: z.enum(Object.keys(NETWORK_PROFILES) as [NetworkProfile, ...NetworkProfile[]]) }),
    run: async (i, ctx) => {
      const page = s(ctx).requirePage();
      const p = NETWORK_PROFILES[i.profile];
      if (s(ctx).name === "chromium") {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", p);
      } else {
        if (i.profile !== "offline" && i.profile !== "normal") throw new Error(`${i.profile} throttling needs chromium`);
        await page.context().setOffline(p.offline);
      }
      return { profile: i.profile };
    },
  }),
  defineTool({
    name: "layout.check",
    description: "Checks every visible control at the current viewport for what a person would hit: cut off by a box with overflow hidden, stuck off-screen in a fixed bar, covered by another element, or a page that scrolls sideways. Run it at each mobile viewport. Saves a screenshot and the findings as evidence.",
    schema: z.object({ label: z.string().describe("evidence name, e.g. layout-court-375") }),
    run: async (i, ctx) => {
      const page = s(ctx).requirePage();
      await page.evaluate(() => window.scrollTo(0, 0));
      const res = await page.evaluate(layoutCheck, null);
      const safe = i.label.replace(/[^\w.-]+/g, "-");
      const rel = `evidence/${ctx.agentId}-${safe}.layout.json`;
      mkdirSync(join(ctx.runDir, "evidence"), { recursive: true });
      writeFileSync(join(ctx.runDir, rel), JSON.stringify(res, null, 2));
      const shot = await s(ctx).screenshot(`${safe}-layout`);
      return { ...res, saved: [rel, shot], browser: s(ctx).name };
    },
  }),
  defineTool({
    name: "a11y.scan",
    description: "axe-core WCAG 2.1 A/AA scan of what is on screen now. Rescan after opening a dialog or showing an error.",
    schema: z.object({ label: z.string().describe("evidence name, e.g. a11y-login-error"), include: z.string().optional().describe("CSS selector to limit the scan") }),
    run: async (i, ctx) => {
      const page = s(ctx).requirePage();
      const { AxeBuilder } = await import("@axe-core/playwright");
      let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
      if (i.include) b = b.include(i.include);
      const res = await b.analyze();
      const rel = `evidence/${ctx.agentId}-${i.label.replace(/[^\w.-]+/g, "-")}.a11y.json`;
      mkdirSync(join(ctx.runDir, "evidence"), { recursive: true });
      writeFileSync(join(ctx.runDir, rel), JSON.stringify(res.violations, null, 2));
      const shot = await s(ctx).screenshot(`${i.label}-a11y`, true);
      return {
        url: page.url(), saved: [rel, shot], violations: res.violations.length,
        issues: res.violations.map((v) => ({
          id: v.id, impact: v.impact, help: v.help, wcag: v.tags.filter((t) => /^wcag\d/.test(t)),
          nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 160), why: n.failureSummary?.split("\n").slice(1, 3).join(" ").trim() })),
        })),
      };
    },
  }),
];

export { BlockedError };
