// A second opinion from a different engine. Tripwire's agents drive the browser with
// Playwright; this replays a short list of steps with Selenium WebDriver (a separate
// project that talks to the browser over the WebDriver protocol) and says whether the
// same thing happened. Two independent tools agreeing is stronger than one tool twice.
//
// Safety is the same as the main browser: every address goes through the Guard, all
// traffic leaves through Tripwire's network guard, and the kill switch quits the driver.
// Selenium cannot filter requests by method, so production targets are refused here.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Guard, KillSwitch, RateLimiter } from "../safety.ts";
import { startEgressProxy } from "./egress.ts";
import { TargetSchema, hostResolverRules, type Target } from "./browser.ts";
import { defineTool } from "./registry.ts";

export const SELENIUM_VERSION = "4.52.0";

export const ReplayStepSchema = z.object({
  do: z.enum(["goto", "click", "fill", "select", "press", "expectText", "expectNoText", "expectUrl"]),
  url: z.string().optional().describe("goto: an allowed URL or a path like /login. expectUrl: text the address must contain"),
  target: TargetSchema.optional().describe("click, fill, select: the element"),
  value: z.string().optional().describe("fill: the text to type. select: the option's visible text. press: Enter, Tab or Escape"),
  text: z.string().optional().describe("expectText, expectNoText: text that must (or must not) be on the page"),
  alts: z.array(TargetSchema).max(6).optional().describe("leave out: other ways to find the same element, recorded by Tripwire when a journey is saved"),
});
export type ReplayStep = z.infer<typeof ReplayStepSchema>;

export interface ReplayStepResult { n: number; do: string; ok: boolean; detail: string; /** Other ways that find the same element, recorded for later repairs. */ alts?: Target[] }
export interface ReplayResult {
  engine: string;
  /** Every step ran and every expectation held. */
  passed: boolean;
  steps: ReplayStepResult[];
  url?: string;
  title?: string;
  /** Run-relative path of the screenshot taken at the end (or at the failing step). */
  screenshot?: string;
  ms: number;
}

/**
 * Finds an element the way a person would describe it. Runs in the page, written here in plain
 * DOM calls so it shares no code with Playwright's locators: that independence is the point.
 */
const FIND = `
const t = arguments[0];
const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
const match = (a, b) => (t.exact ? norm(a) === norm(b) : norm(a).toLowerCase().includes(norm(b).toLowerCase()));
const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
const labels = (el) => (el.labels ? Array.from(el.labels).map((l) => l.textContent).join(" ") : "");
const name = (el) => el.getAttribute("aria-label") || labels(el) || el.getAttribute("alt") || el.getAttribute("title")
  || (el.tagName === "INPUT" && (el.type === "submit" || el.type === "button") ? el.value : el.textContent);
const ROLE = {
  button: "button,[role=button],input[type=submit],input[type=button]", link: "a[href],[role=link]",
  textbox: "input:not([type]),input[type=text],input[type=email],input[type=password],input[type=search],input[type=tel],input[type=url],input[type=number],textarea,[role=textbox]",
  checkbox: "input[type=checkbox],[role=checkbox]", radio: "input[type=radio],[role=radio]", combobox: "select,[role=combobox]",
  heading: "h1,h2,h3,h4,h5,h6,[role=heading]", img: "img,[role=img]", listitem: "li,[role=listitem]", row: "tr,[role=row]", cell: "td,[role=cell]",
};
let els = [];
if (t.role) { els = Array.from(document.querySelectorAll(ROLE[t.role] || '[role="' + t.role + '"]')); if (t.name) els = els.filter((e) => match(name(e), t.name)); }
else if (t.label) els = Array.from(document.querySelectorAll("input,textarea,select")).filter((e) => match(e.getAttribute("aria-label") || labels(e), t.label));
else if (t.placeholder) els = Array.from(document.querySelectorAll("[placeholder]")).filter((e) => match(e.getAttribute("placeholder"), t.placeholder));
else if (t.testId) els = Array.from(document.querySelectorAll("[data-testid]")).filter((e) => e.getAttribute("data-testid") === t.testId);
else if (t.text) els = Array.from(document.querySelectorAll("body *")).filter((e) => match(e.textContent, t.text) && !Array.from(e.children).some((c) => match(c.textContent, t.text)));
else if (t.css) els = Array.from(document.querySelectorAll(t.css));
els = els.filter(vis);
return els[t.nth || 0] || null;
`;

/**
 * Other ways to find an element that was just found: each one is kept only if it finds that same
 * element and nothing else first. Used later to repair a saved journey when the page changes.
 */
const ALTS = `
const el = arguments[0];
const find = function () { ${FIND} };
const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
const out = [];
const tid = el.getAttribute("data-testid"); if (tid) out.push({ testId: tid });
if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id)) out.push({ css: "#" + el.id });
const lab = norm(el.getAttribute("aria-label") || (el.labels ? Array.from(el.labels).map((l) => l.textContent).join(" ") : ""));
if (lab && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) out.push({ label: lab, exact: true });
const ph = el.getAttribute("placeholder"); if (ph) out.push({ placeholder: ph, exact: true });
const nm = el.getAttribute("name"); if (nm && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) out.push({ css: el.tagName.toLowerCase() + '[name="' + nm + '"]' });
const txt = norm(el.textContent);
const role = el.getAttribute("role") || (el.tagName === "A" ? "link" : el.tagName === "BUTTON" ? "button" : "");
if (role && txt && txt.length <= 60) out.push({ role: role, name: txt, exact: true });
if (txt && txt.length <= 60 && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) out.push({ text: txt, exact: true });
return out.filter((t) => find(t) === el);
`;

const describe = (t: Target) => t.role ? `${t.role}${t.name ? ` "${t.name}"` : ""}` : t.label ? `field "${t.label}"` : t.text ? `"${t.text}"` : t.placeholder ? `placeholder "${t.placeholder}"` : t.testId ? `test id ${t.testId}` : t.css ?? "element";
const WAIT = 6_000;

export interface ReplayOptions {
  startUrl: string;
  steps: ReplayStep[];
  guard: Guard;
  kill: KillSwitch;
  rate: RateLimiter;
  runDir: string;
  agentId: string;
  viewport?: string;
}

let shots = 0;

/** Replays the steps in Chrome through Selenium WebDriver and reports what happened. */
export async function replayWithSelenium(o: ReplayOptions): Promise<ReplayResult> {
  o.kill.check();
  const env = o.guard.url(o.startUrl);
  if (env === "production") throw new Error("The second engine does not run on production targets: Selenium cannot hold the read-only rules there. Use it on staging or a preview.");
  const [width, height] = (o.viewport ?? "1440x900").split("x").map(Number);
  if (!width || !height) throw new Error(`viewport must look like 1440x900, got "${o.viewport}"`);
  // Selenium Manager finds the driver for the installed Chrome. Keep it from phoning home with usage stats.
  process.env.SE_AVOID_STATS = "true";
  const { Builder, Key, until } = await import("selenium-webdriver");
  const chrome = (await import("selenium-webdriver/chrome.js")).default;
  const { Select } = await import("selenium-webdriver/lib/select.js");

  const started = Date.now();
  const egress = await startEgressProxy((u) => o.guard.isAllowed(u));
  const opts = new chrome.Options();
  opts.addArguments("--headless=new", `--window-size=${width},${height}`, `--proxy-server=${egress.server}`, "--proxy-bypass-list=<-loopback>",
    hostResolverRules(o.guard.cfg.targets.map((t) => t.url)), "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync");
  const driver = await new Builder().forBrowser("chrome").setChromeOptions(opts).build().catch(async (e) => { await egress.close(); throw new Error(`Selenium could not start Chrome: ${(e as Error).message.split("\n")[0]}. Run "pnpm tripwire engines" to check the second engine.`); });
  const quit = async () => { await driver.quit().catch(() => {}); await egress.close().catch(() => {}); };
  const unregister = o.kill.register(quit);
  const results: ReplayStepResult[] = [];
  let screenshot: string | undefined;
  let url: string | undefined;
  let title: string | undefined;
  try {
    await driver.manage().setTimeouts({ pageLoad: 20_000, script: 10_000 });
    const caps = await driver.getCapabilities();
    const engine = `Selenium WebDriver ${SELENIUM_VERSION}, ${caps.getBrowserName()} ${String(caps.getBrowserVersion() ?? "").split(".")[0]}`;
    const go = async (to: string) => {
      const abs = new URL(to, url ?? o.startUrl).href;
      o.guard.url(abs);
      await o.rate.take(abs, o.guard.ratePerSecond(env), o.kill.signal);
      await driver.get(abs);
      url = await driver.getCurrentUrl();
    };
    let alts: Target[] | undefined;
    const find = async (t: Target | undefined) => {
      if (!t) throw new Error("this step needs a target");
      const el = await driver.wait(async () => (await driver.executeScript(FIND, t)) as import("selenium-webdriver").WebElement | null, WAIT).catch(() => null);
      if (!el) throw new Error(`could not find ${describe(t)}`);
      const same = JSON.stringify(t);
      alts = ((await driver.executeScript(ALTS, el).catch(() => [])) as Target[]).filter((a) => JSON.stringify(a) !== same).slice(0, 6);
      return el;
    };
    const bodyText = async () => String(await driver.executeScript("return document.body ? document.body.innerText : ''"));
    await go(o.startUrl);
    let n = 0;
    for (const s of o.steps) {
      n++;
      o.kill.check();
      alts = undefined;
      try {
        let detail = "";
        if (s.do === "goto") { if (!s.url) throw new Error("goto needs a url"); await go(s.url); detail = `at ${url}`; }
        else if (s.do === "click") { const el = await find(s.target); await driver.executeScript("arguments[0].scrollIntoView({block:'center'})", el); await el.click(); detail = `clicked ${describe(s.target!)}`; }
        else if (s.do === "fill") { const el = await find(s.target); await el.clear(); await el.sendKeys(s.value ?? ""); detail = `typed into ${describe(s.target!)}`; }
        else if (s.do === "select") { const el = await find(s.target); await new Select(el).selectByVisibleText(s.value ?? ""); detail = `chose "${s.value}"`; }
        else if (s.do === "press") {
          const key = { enter: Key.ENTER, tab: Key.TAB, escape: Key.ESCAPE }[(s.value ?? "Enter").toLowerCase()];
          if (!key) throw new Error("press takes Enter, Tab or Escape");
          await driver.switchTo().activeElement().sendKeys(key); detail = `pressed ${s.value ?? "Enter"}`;
        } else if (s.do === "expectText") {
          if (!s.text) throw new Error("expectText needs text");
          const want = s.text.toLowerCase();
          const ok = await driver.wait(async () => (await bodyText()).toLowerCase().includes(want), WAIT).catch(() => false);
          if (!ok) throw new Error(`"${s.text}" is not on the page`);
          detail = `"${s.text}" is on the page`;
        } else if (s.do === "expectNoText") {
          if (!s.text) throw new Error("expectNoText needs text");
          await driver.sleep(600);
          if ((await bodyText()).toLowerCase().includes(s.text.toLowerCase())) throw new Error(`"${s.text}" is on the page`);
          detail = `"${s.text}" is not on the page`;
        } else {
          if (!s.url) throw new Error("expectUrl needs url");
          const ok = await driver.wait(until.urlContains(s.url), WAIT).then(() => true).catch(() => false);
          if (!ok) throw new Error(`the address is ${await driver.getCurrentUrl()}, which does not contain "${s.url}"`);
          detail = `the address contains "${s.url}"`;
        }
        // A click or key press may have moved the page: the new address has to be allowed too.
        url = await driver.getCurrentUrl();
        if (/^https?:/i.test(url)) o.guard.url(url);
        results.push({ n, do: s.do, ok: true, detail, ...((alts as Target[] | undefined)?.length ? { alts } : {}) });
      } catch (e) {
        results.push({ n, do: s.do, ok: false, detail: (e as Error).message.split("\n")[0] });
        break;
      }
    }
    title = await driver.getTitle().catch(() => undefined);
    url = await driver.getCurrentUrl().catch(() => url);
    const png = await driver.takeScreenshot().catch(() => undefined);
    if (png) {
      const dir = join(o.runDir, "evidence");
      mkdirSync(dir, { recursive: true });
      const file = `${o.agentId}-second-engine-${++shots}.png`;
      writeFileSync(join(dir, file), Buffer.from(png, "base64"));
      screenshot = `evidence/${file}`;
    }
    return { engine, passed: results.length === o.steps.length && results.every((r) => r.ok), steps: results, url, title, screenshot, ms: Date.now() - started };
  } finally {
    unregister();
    await quit();
  }
}

/** Can the second engine start here? Launches Chrome through Selenium on a blank page and quits. */
export async function secondEngineStatus(): Promise<{ ok: boolean; detail: string }> {
  process.env.SE_AVOID_STATS = "true";
  try {
    const { Builder } = await import("selenium-webdriver");
    const chrome = (await import("selenium-webdriver/chrome.js")).default;
    const opts = new chrome.Options();
    opts.addArguments("--headless=new", "--no-first-run", "--disable-background-networking");
    const driver = await new Builder().forBrowser("chrome").setChromeOptions(opts).build();
    try {
      const caps = await driver.getCapabilities();
      return { ok: true, detail: `Selenium WebDriver ${SELENIUM_VERSION} with ${caps.getBrowserName()} ${caps.getBrowserVersion()}` };
    } finally { await driver.quit().catch(() => {}); }
  } catch (e) {
    return { ok: false, detail: (e as Error).message.split("\n")[0] };
  }
}

export const secondEngineTools = [
  defineTool({
    name: "verify.secondEngine",
    description: "Replay a short journey in a second, independent browser engine (Selenium WebDriver) and learn whether the same thing happens there. Use it before you confirm a Critical or High bug, and on one critical flow that passed, so a result never rests on one tool. Starts signed out in a fresh browser: include the login steps if the journey needs them. Staging and preview targets only.",
    schema: z.object({
      url: z.string().describe("where the journey starts (an allowed URL)"),
      steps: z.array(ReplayStepSchema).min(1).max(25).describe("the journey, ending in at least one expect step that states what you saw in the main browser"),
      viewport: z.string().default("1440x900"),
      name: z.string().max(80).optional().describe("a short name for this journey, e.g. 'Sign in and reach the account page'. When both engines agree it is saved under this name, so it can be replayed later without a model"),
      kind: z.enum(["flow", "bug"]).default("flow").describe("flow: a path that works and should keep working. bug: the journey reproduces a bug, and its expect steps state the wrong behaviour you saw"),
    }),
    run: async (i, ctx) => {
      const r = await replayWithSelenium({ startUrl: i.url, steps: i.steps, viewport: i.viewport, guard: ctx.guard, kill: ctx.kill, rate: ctx.rate, runDir: ctx.runDir, agentId: ctx.agentId });
      const failed = r.steps.find((s) => !s.ok);
      // Only a journey both engines agree on is worth keeping.
      let saved: { journey: string; test: string } | undefined;
      const keep = ({ journey, test }: { journey: string; test: string }) => ({ journey, test });
      if (r.passed && i.name) {
        const { saveJourney } = await import("../journeys.ts");
        const base = ctx.cfg.targets.find((t) => new URL(t.url).origin === new URL(i.url, ctx.cfg.targets[0].url).origin)?.url ?? ctx.cfg.targets[0].url;
        const at = new URL(i.url, base);
        saved = keep(saveJourney(ctx.runDir, base, { name: i.name, kind: i.kind, start: `${at.pathname}${at.search}`, viewport: i.viewport, savedBy: ctx.agentId, savedAt: new Date().toISOString(), steps: i.steps.map((s, k) => ({ ...s, ...(r.steps[k]?.alts ? { alts: r.steps[k].alts } : {}) })) }, ctx.vault));
      }
      return {
        ...r,
        steps: r.steps.map(({ alts: _alts, ...s }) => s),
        ...(saved ? { saved, savedNote: "Saved for replay without a model. Name the test file in your finding." } : {}),
        verdict: r.passed
          ? "Both engines agree: every step and expectation held in the second engine too. Say so in the finding or the review, and attach the screenshot."
          : `The second engine disagrees at step ${failed?.n ?? r.steps.length + 1} (${failed?.detail ?? "it did not finish"}). Look at the screenshot. If your steps were right, the result depends on the engine: report it as needs_review, not as confirmed.`,
      };
    },
  }),
];
