// Saved journeys: a browser journey that two engines agreed on is kept as data and as a
// Playwright test file, so it can be replayed later by code alone. No model, no spend.
//   - a "flow" journey is a critical path that passed: a replay that fails means it broke.
//   - a "bug" journey reproduces a bug: a replay that still passes means the bug is still there.
// Replays may repair how an element is found (from other ways recorded when the journey was
// saved). They never touch what the journey expects: a repair that changed an expectation would
// make a broken app look healthy.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { z } from "zod";
import { ReplayStepSchema, type ReplayStep } from "./tools/second-engine.ts";
import { BrowserSession, locate, type Target } from "./tools/browser.ts";
import type { Guard, KillSwitch, RateLimiter, Vault } from "./safety.ts";

export const JourneySchema = z.object({
  name: z.string(),
  kind: z.enum(["flow", "bug"]),
  /** Where it starts, as a path on the target ("/login"). */
  start: z.string(),
  viewport: z.string().default("1440x900"),
  steps: z.array(ReplayStepSchema).min(1),
  savedBy: z.string().optional(),
  savedAt: z.string().optional(),
});
export type Journey = z.infer<typeof JourneySchema>;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "journey";
const js = (s: string) => JSON.stringify(s);
const ACCOUNT = /\{\{\s*account\.([^{}]+?)\.(\w+)\s*\}\}/g;
const envOf = (role: string, field: string) => `TRIPWIRE_ACCOUNT_${role.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_${field.toUpperCase()}`;
/** A typed value in the test file: account placeholders become values read from the environment. */
function value(v: string): string {
  if (!ACCOUNT.test(v)) return js(v);
  ACCOUNT.lastIndex = 0;
  const parts: string[] = [];
  let last = 0;
  for (const m of v.matchAll(ACCOUNT)) { if (m.index! > last) parts.push(js(v.slice(last, m.index))); parts.push(`process.env.${envOf(m[1], m[2])}`); last = m.index! + m[0].length; }
  if (last < v.length) parts.push(js(v.slice(last)));
  return parts.join(" + ");
}
const needs = (j: Journey) => [...new Set(j.steps.flatMap((s) => [...(s.value ?? "").matchAll(ACCOUNT)].map((m) => envOf(m[1], m[2]))))];

function locator(t: Target): string {
  const exact = t.exact ? ", exact: true" : "";
  const base = t.role ? `page.getByRole(${js(t.role)}${t.name ? `, { name: ${js(t.name)}${exact} }` : ""})`
    : t.label ? `page.getByLabel(${js(t.label)}${t.exact ? ", { exact: true }" : ""})`
    : t.placeholder ? `page.getByPlaceholder(${js(t.placeholder)}${t.exact ? ", { exact: true }" : ""})`
    : t.testId ? `page.getByTestId(${js(t.testId)})`
    : t.text ? `page.getByText(${js(t.text)}${t.exact ? ", { exact: true }" : ""})`
    : `page.locator(${js(t.css ?? "body")})`;
  return t.nth !== undefined ? `${base}.nth(${t.nth})` : base;
}
const regex = (s: string) => `/${s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/`;

/** The journey as a Playwright test a developer can keep in their own suite. */
export function renderPlaywrightSpec(j: Journey): string {
  const lines = j.steps.map((s) => {
    if (s.do === "goto") return `  await page.goto(${js(s.url ?? "/")});`;
    if (s.do === "click") return `  await ${locator(s.target!)}.click();`;
    if (s.do === "fill") return `  await ${locator(s.target!)}.fill(${value(s.value ?? "")});`;
    if (s.do === "select") return `  await ${locator(s.target!)}.selectOption({ label: ${js(s.value ?? "")} });`;
    if (s.do === "press") return `  await page.keyboard.press(${js(s.value ?? "Enter")});`;
    if (s.do === "expectText") return `  await expect(page.locator("body")).toContainText(${js(s.text ?? "")}, { ignoreCase: true });`;
    if (s.do === "expectNoText") return `  await expect(page.locator("body")).not.toContainText(${js(s.text ?? "")}, { ignoreCase: true });`;
    return `  await expect(page).toHaveURL(${regex(s.url ?? "")});`;
  });
  const env = needs(j);
  const note = j.kind === "bug"
    ? "// This test reproduces a bug: it passes while the bug is still there.\n// When it starts failing, the bug no longer shows. Check the fix, then rewrite the expectations for the fixed behaviour.\n"
    : "// This journey worked in two browser engines when Tripwire saved it. If it fails, something it guards broke.\n";
  const [w, h] = j.viewport.split("x").map(Number);
  return `// Written by Tripwire QA from a journey its agents ran. Run with: npm install && npx playwright install chromium && npm test
import { test, expect } from "@playwright/test";

${note}test.use({ viewport: { width: ${w || 1440}, height: ${h || 900} } });

test(${js(`${j.kind === "bug" ? "Reproduces: " : ""}${j.name}`)}, async ({ page }) => {
${env.length ? `  test.skip(${env.map((n) => `!process.env.${n}`).join(" || ")}, ${js(`Set ${env.join(" and ")} to run this journey`)});\n` : ""}  await page.goto(${js(j.start)});
${lines.join("\n")}
});
`;
}

const playwrightVersion = () => { try { return String(createRequire(import.meta.url)("playwright/package.json").version); } catch { return "latest"; } };

/** Puts account placeholders back where a password was typed, so no secret is written to disk. */
function withoutSecrets(steps: ReplayStep[], vault: Vault): ReplayStep[] {
  return steps.map((s) => (s.value === undefined ? s : { ...s, value: vault.unfill(s.value) }));
}

/** Writes <run>/exports/journeys/<name>.json and the matching Playwright project under <run>/exports/playwright. */
export function saveJourney(runDir: string, baseUri: string, j: Journey, vault: Vault) {
  const clean: Journey = { ...j, steps: withoutSecrets(j.steps, vault) };
  const file = slug(j.name);
  const data = join(runDir, "exports", "journeys");
  const proj = join(runDir, "exports", "playwright");
  mkdirSync(data, { recursive: true });
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(data, `${file}.json`), vault.redact(`${JSON.stringify(clean, null, 2)}\n`));
  if (!existsSync(join(proj, "package.json"))) writeFileSync(join(proj, "package.json"), `${JSON.stringify({ name: "tripwire-journeys", private: true, type: "module", scripts: { test: "playwright test" }, devDependencies: { "@playwright/test": playwrightVersion() } }, null, 2)}\n`);
  writeFileSync(join(proj, "playwright.config.mjs"), `// The address under test comes from TRIPWIRE_BASE_URI, with the target Tripwire tested as the default.\nexport default { testMatch: "*.spec.mjs", use: { baseURL: process.env.TRIPWIRE_BASE_URI || ${js(baseUri.replace(/\/$/, ""))} } };\n`);
  writeFileSync(join(proj, `${file}.spec.mjs`), vault.redact(renderPlaywrightSpec(clean)));
  return { journey: `exports/journeys/${file}.json`, test: `exports/playwright/${file}.spec.mjs`, file: join(data, `${file}.json`) };
}

export function listJourneys(runDir: string): { file: string; journey: Journey }[] {
  const dir = join(runDir, "exports", "journeys");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().flatMap((f) => {
    const r = JourneySchema.safeParse(JSON.parse(readFileSync(join(dir, f), "utf8")));
    return r.success ? [{ file: join(dir, f), journey: r.data }] : [];
  });
}

/** One step in plain words, for people. A password placeholder is named, never shown. */
export function describeStep(s: ReplayStep): string {
  const what = s.target ? describe(s.target) : "";
  const typed = (s.value ?? "").replace(ACCOUNT, (_m, role: string, field: string) => `the ${role.trim()} ${field}`);
  if (s.do === "goto") return `Go to ${s.url ?? "/"}`;
  if (s.do === "click") return `Click ${what}`;
  if (s.do === "fill") return `Type ${/^the \S+ \w+$/.test(typed) ? typed : `"${typed}"`} into ${what}`;
  if (s.do === "select") return `Choose "${s.value ?? ""}" in ${what}`;
  if (s.do === "press") return `Press ${s.value ?? "Enter"}`;
  if (s.do === "expectText") return `Expect to see "${s.text ?? ""}"`;
  if (s.do === "expectNoText") return `Expect not to see "${s.text ?? ""}"`;
  return `Expect the address to contain "${s.url ?? ""}"`;
}

/** The last replay of a journey, kept beside it so the dashboard and the CLI show the same thing. */
export interface JourneyLast { at: string; outcome: JourneyResult["outcome"]; good: boolean; passed: boolean; ms: number; failedStep?: { n: number; detail: string }; repairs: Repair[] }
const lastFile = (journeyFile: string) => join(journeyFile, "..", "results", journeyFile.split(/[\\/]/).pop()!);
export function saveJourneyResult(journeyFile: string, r: JourneyResult): JourneyLast {
  const bad = r.passed ? undefined : r.steps.at(-1);
  const last: JourneyLast = { at: new Date().toISOString(), outcome: r.outcome, good: r.good, passed: r.passed, ms: r.ms, ...(bad ? { failedStep: { n: bad.n, detail: bad.detail } } : {}), repairs: r.repairs };
  mkdirSync(join(journeyFile, "..", "results"), { recursive: true });
  writeFileSync(lastFile(journeyFile), `${JSON.stringify(last, null, 2)}\n`);
  return last;
}
export function readJourneyResult(journeyFile: string): JourneyLast | undefined {
  try { return JSON.parse(readFileSync(lastFile(journeyFile), "utf8")) as JourneyLast; } catch { return undefined; }
}

// ---------- replay by code ----------

export interface Repair { step: number; from: Target; to: Target }
export interface JourneyStepResult { n: number; do: string; ok: boolean; detail: string; repaired?: boolean }
export interface JourneyResult {
  name: string;
  kind: "flow" | "bug";
  /** Every step ran and every expectation held. */
  passed: boolean;
  /** What that means for this kind of journey, in plain words. */
  outcome: "still works" | "broke" | "bug still there" | "bug no longer shows";
  /** True when the app is in the state you want: a flow that works, or a bug that is gone. */
  good: boolean;
  steps: JourneyStepResult[];
  repairs: Repair[];
  ms: number;
}

function describe(t: Target): string { return describeTarget(t); }
const describeTarget = (t: Target) => t.role ? `${t.role}${t.name ? ` "${t.name}"` : ""}` : t.label ? `field "${t.label}"` : t.text ? `"${t.text}"` : t.placeholder ? `placeholder "${t.placeholder}"` : t.testId ? `test id ${t.testId}` : t.css ?? "element";
const FIND_MS = 5_000, ALT_MS = 1_500, EXPECT_MS = 6_000;

export interface ReplayJourneyInput { journey: Journey; baseUri: string; guard: Guard; rate: RateLimiter; kill: KillSwitch; vault: Vault; runDir: string }

/** Replays one journey in Playwright under the same allowlist and network guard as a run. Never on production. */
export async function replayJourney(o: ReplayJourneyInput): Promise<JourneyResult> {
  const t0 = performance.now();
  const j = o.journey;
  const start = new URL(j.start, o.baseUri).href;
  if (o.guard.url(start) === "production") throw new Error("Saved journeys never replay on a production target: they click and type. Point the config at staging or a preview.");
  const session = new BrowserSession({ agentId: "replay", runDir: o.runDir, guard: o.guard, rate: o.rate, kill: o.kill });
  const steps: JourneyStepResult[] = [];
  const repairs: Repair[] = [];
  try {
    await session.open(start, "chromium", j.viewport);
    const page = session.requirePage();
    const body = async () => (await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "")).toLowerCase();
    const until = async (test: () => Promise<boolean>, ms: number) => { const end = Date.now() + ms; for (;;) { if (await test()) return true; if (Date.now() > end) return false; await page.waitForTimeout(150); } };
    // The element, by the recorded way first, then by the other ways recorded when the journey was saved.
    const find = async (s: ReplayStep, n: number) => {
      if (!s.target) throw new Error("this step needs a target");
      const first = locate(page, s.target).first();
      if (await first.waitFor({ state: "visible", timeout: FIND_MS }).then(() => true, () => false)) return { loc: first, repaired: false };
      for (const alt of s.alts ?? []) {
        const loc = locate(page, alt);
        if (await loc.first().waitFor({ state: "visible", timeout: ALT_MS }).then(() => true, () => false) && await loc.count() === 1) { repairs.push({ step: n, from: s.target, to: alt }); return { loc: loc.first(), repaired: true }; }
      }
      throw new Error(`could not find ${describe(s.target)}`);
    };
    let n = 0;
    for (const raw of j.steps) {
      n++;
      o.kill.check();
      const s = raw.value === undefined ? raw : { ...raw, value: o.vault.fill(raw.value) };
      try {
        let detail = "", repaired = false;
        if (s.do === "goto") { const to = new URL(s.url ?? "/", page.url()).href; o.guard.url(to); await o.rate.take(to, o.guard.ratePerSecond(session.env), o.kill.signal); await page.goto(to, { waitUntil: "domcontentloaded" }); detail = `at ${page.url()}`; }
        else if (s.do === "click") { const f = await find(s, n); repaired = f.repaired; await f.loc.click({ timeout: FIND_MS }); detail = `clicked ${describe(s.target!)}`; }
        else if (s.do === "fill") { const f = await find(s, n); repaired = f.repaired; await f.loc.fill(s.value ?? "", { timeout: FIND_MS }); detail = `typed into ${describe(s.target!)}`; }
        else if (s.do === "select") { const f = await find(s, n); repaired = f.repaired; await f.loc.selectOption({ label: s.value ?? "" }, { timeout: FIND_MS }); detail = `chose "${s.value}"`; }
        else if (s.do === "press") { await page.keyboard.press(s.value ?? "Enter"); detail = `pressed ${s.value ?? "Enter"}`; }
        else if (s.do === "expectText") { const want = (s.text ?? "").toLowerCase(); if (!await until(async () => (await body()).includes(want), EXPECT_MS)) throw new Error(`"${s.text}" is not on the page`); detail = `"${s.text}" is on the page`; }
        else if (s.do === "expectNoText") { await page.waitForTimeout(600); if ((await body()).includes((s.text ?? "").toLowerCase())) throw new Error(`"${s.text}" is on the page`); detail = `"${s.text}" is not on the page`; }
        else { if (!await until(async () => page.url().includes(s.url ?? ""), EXPECT_MS)) throw new Error(`the address is ${page.url()}, which does not contain "${s.url}"`); detail = `the address contains "${s.url}"`; }
        if (/^https?:/i.test(page.url())) o.guard.url(page.url());
        steps.push({ n, do: s.do, ok: true, detail: repaired ? `${detail} (found another way)` : detail, ...(repaired ? { repaired } : {}) });
      } catch (e) {
        steps.push({ n, do: s.do, ok: false, detail: o.vault.redact((e as Error).message.split("\n")[0]) });
        break;
      }
    }
  } finally {
    await session.close().catch(() => {});
  }
  const passed = steps.length === j.steps.length && steps.every((s) => s.ok);
  const outcome = j.kind === "flow" ? (passed ? "still works" : "broke") : (passed ? "bug still there" : "bug no longer shows");
  return { name: j.name, kind: j.kind, passed, outcome, good: j.kind === "flow" ? passed : !passed, steps, repairs, ms: Math.round(performance.now() - t0) };
}

/**
 * Applies repairs to a journey. The only thing a repair can change is how a click, fill or select
 * step finds its element: the old way moves to the list of other ways. Expectations, typed values,
 * addresses and the order of steps are copied as they are.
 */
export function repairJourney(j: Journey, repairs: Repair[]): Journey {
  const steps = j.steps.map((s, i) => {
    const r = repairs.find((x) => x.step === i + 1);
    if (!r || !s.target || !["click", "fill", "select"].includes(s.do)) return s;
    if (!(s.alts ?? []).some((a) => JSON.stringify(a) === JSON.stringify(r.to))) return s;
    return { ...s, target: r.to, alts: [s.target, ...(s.alts ?? []).filter((a) => JSON.stringify(a) !== JSON.stringify(r.to))] };
  });
  return { ...j, steps };
}
