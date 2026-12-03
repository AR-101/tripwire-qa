// Test tools used by agents in Claude Code mode: a11y, http, crawl.
// Every tool checks the allowlist first.
import { writeFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { checkUrl, type TripwireConfig } from "./config.ts";
import { runsDir } from "./run.ts";

function assertAllowed(url: string, cfg: TripwireConfig) {
  const r = checkUrl(url, cfg);
  if (!r.allowed) throw new Error(`BLOCKED: ${r.reason}`);
  return r;
}

/** Per-origin rate limit shared across processes through a small timestamp file. */
async function rateLimit(root: string, url: string, perSecond: number) {
  const file = join(runsDir(root), ".rate.json");
  mkdirSync(runsDir(root), { recursive: true });
  const o = new URL(url).origin;
  let state: Record<string, number> = {};
  try { state = JSON.parse(readFileSync(file, "utf8")); } catch {}
  const gap = 1000 / Math.max(perSecond, 0.1);
  const wait = (state[o] ?? 0) + gap - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  state[o] = Date.now();
  writeFileSync(file, JSON.stringify(state));
}

// ---------- a11y ----------
type Step = { op: string; arg: string; value?: string };
export function parseSteps(s = ""): Step[] {
  return s.split(";").map((x) => x.trim()).filter(Boolean).map((x) => {
    const i = x.indexOf(":");
    if (i < 0) return { op: x, arg: "" };
    const op = x.slice(0, i).trim();
    const rest = x.slice(i + 1);
    const eq = rest.indexOf("=");
    return eq >= 0 && op === "fill" ? { op, arg: rest.slice(0, eq).trim(), value: rest.slice(eq + 1) } : { op, arg: rest.trim() };
  });
}

type PwPage = import("playwright").Page;

const STEP_HELP = "fill:Label=value, click:Name, check:Label, uncheck:Label, hover:Name, accept, press:Key, wait:ms, goto:/path";

/**
 * The --do steps shared by a11y and layout. A confirm, alert or prompt is dismissed unless the step
 * right before the click is `accept` (never on production). Returns every dialog it saw.
 */
async function runSteps(page: PwPage, steps: string | undefined, url: string, cfg: TripwireConfig) {
  const dialogs: string[] = [];
  let accept = false;
  page.on("dialog", (d) => {
    const yes = accept && d.type() !== "beforeunload";
    accept = false;
    dialogs.push(`${d.type()} "${d.message().replace(/\s+/g, " ").slice(0, 160)}" ${yes ? "accepted" : "dismissed"}`);
    void (yes ? d.accept() : d.dismiss()).catch(() => {});
  });
  const control = async (name: string) => {
    const btn = page.getByRole("button", { name });
    return ((await btn.count()) ? btn : page.getByRole("link", { name })).last();
  };
  for (const s of parseSteps(steps)) {
    if (s.op === "fill") await page.getByLabel(s.arg, { exact: false }).first().fill(s.value ?? "");
    else if (s.op === "click") await (await control(s.arg)).click();
    else if (s.op === "check") await page.getByLabel(s.arg, { exact: false }).first().check();
    else if (s.op === "uncheck") await page.getByLabel(s.arg, { exact: false }).first().uncheck();
    else if (s.op === "hover") await (await control(s.arg)).hover();
    else if (s.op === "accept") {
      if (checkUrl(page.url(), cfg).target?.env === "production") throw new Error("accept: Tripwire never says yes to a confirm or prompt on production.");
      accept = true;
    }
    else if (s.op === "press") await page.keyboard.press(s.arg);
    else if (s.op === "wait") await page.waitForTimeout(Number(s.arg) || 500);
    else if (s.op === "goto") { assertAllowed(new URL(s.arg, url).href, cfg); await page.goto(new URL(s.arg, url).href, { waitUntil: "networkidle" }); }
    else throw new Error(`Unknown step "${s.op}". Use ${STEP_HELP}`);
  }
  return dialogs;
}

// ---------- layout ----------
/** Same check as layout.check in App mode: controls a person cannot reach at this viewport. */
export async function layout(root: string, cfg: TripwireConfig, url: string, opts: { viewport?: string; steps?: string; out?: string; label?: string }) {
  assertAllowed(url, cfg);
  const { chromium } = await import("playwright");
  const { layoutCheck } = await import("@tripwire/core/tools/layout");
  const [w, h] = (opts.viewport ?? "375x812").split("x").map(Number);
  const { browser, guard } = await guardedChromium(chromium, cfg);
  try {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await context.newPage();
    await page.route("**/*", (route) => (checkUrl(route.request().url(), cfg).allowed || route.request().url().startsWith("data:") ? route.continue() : route.abort()));
    await page.goto(url, { waitUntil: "networkidle" });
    const dialogs = await runSteps(page, opts.steps, url, cfg);
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, 0));
    const res = await page.evaluate(layoutCheck, null);
    const label = opts.label ?? `layout-${new URL(url).pathname.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}-${w}`;
    let saved: string[] = [];
    if (opts.out) {
      mkdirSync(join(opts.out, "evidence"), { recursive: true });
      writeFileSync(join(opts.out, "evidence", `${label}.layout.json`), JSON.stringify(res, null, 2));
      await page.screenshot({ path: join(opts.out, "evidence", `${label}.png`) });
      saved = [`evidence/${label}.layout.json`, `evidence/${label}.png`];
    }
    return { ...res, ...(dialogs.length ? { dialogs } : {}), saved };
  } finally { await browser.close(); await guard.close(); }
}

/** Chromium whose every connection goes through Tripwire's network guard (allowlist enforced for workers too). */
async function guardedChromium(chromium: typeof import("playwright").chromium, cfg: TripwireConfig) {
  const { startEgressProxy } = await import("@tripwire/core/tools/egress");
  const guard = await startEgressProxy((u) => checkUrl(u, cfg).allowed);
  try { return { browser: await chromium.launch({ proxy: { server: guard.server } }), guard }; }
  catch (e) { await guard.close(); throw e; }
}

export async function a11y(root: string, cfg: TripwireConfig, url: string, opts: { viewport?: string; steps?: string; out?: string; label?: string }) {
  assertAllowed(url, cfg);
  const { chromium } = await import("playwright");
  const { AxeBuilder } = await import("@axe-core/playwright");
  const [w, h] = (opts.viewport ?? "1440x900").split("x").map(Number);
  const { browser, guard } = await guardedChromium(chromium, cfg);
  try {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await context.newPage();
    await page.route("**/*", (route) => (checkUrl(route.request().url(), cfg).allowed || route.request().url().startsWith("data:") ? route.continue() : route.abort()));
    await page.goto(url, { waitUntil: "networkidle" });
    const dialogs = await runSteps(page, opts.steps, url, cfg);
    await page.waitForTimeout(300);
    const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const label = opts.label ?? `a11y-${new URL(url).pathname.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}`;
    let saved: string[] = [];
    if (opts.out) {
      mkdirSync(join(opts.out, "evidence"), { recursive: true });
      writeFileSync(join(opts.out, "evidence", `${label}.json`), JSON.stringify(res.violations, null, 2));
      await page.screenshot({ path: join(opts.out, "evidence", `${label}.png`), fullPage: true });
      saved = [`evidence/${label}.json`, `evidence/${label}.png`];
    }
    return {
      url: page.url(), viewport: `${w}x${h}`, violations: res.violations.length,
      issues: res.violations.map((v) => ({
        id: v.id, impact: v.impact, help: v.help, wcag: v.tags.filter((t) => /^wcag\d/.test(t)),
        nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 160), why: n.failureSummary?.split("\n").slice(1, 3).join(" ").trim() })),
      })),
      ...(dialogs.length ? { dialogs } : {}),
      saved,
    };
  } finally { await browser.close(); await guard.close(); }
}

// ---------- http ----------
/**
 * A named cookie jar for `tripwire http --session NAME`, kept in the run folder so an agent can log in
 * once and make signed-in calls after it. Values never appear in output or evidence.
 */
function sessionJar(out: string | undefined, name: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(name)) throw new Error("--session takes a short name: letters, digits and dashes.");
  if (!out) throw new Error("--session needs an active run folder (tripwire run new, or tripwire pr prepare).");
  const file = join(out, ".sessions", `${name}.json`);
  const jar: Record<string, Record<string, string>> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return {
    header: (origin: string) => Object.entries(jar[origin] ?? {}).map(([k, v]) => `${k}=${v}`).join("; "),
    take: (origin: string, setCookies: string[]) => {
      const box = (jar[origin] ??= {});
      for (const c of setCookies) {
        const [pair, ...attrs] = c.split(";");
        const i = pair.indexOf("=");
        if (i < 1) continue;
        const k = pair.slice(0, i).trim(), v = pair.slice(i + 1).trim();
        const gone = attrs.some((a) => /^\s*max-age=\s*(0|-\d+)\s*$/i.test(a) || (/^\s*expires=/i.test(a) && Date.parse(a.split("=").slice(1).join("=")) < Date.now()));
        if (gone || !v) delete box[k]; else box[k] = v;
      }
      mkdirSync(join(out, ".sessions"), { recursive: true });
      writeFileSync(file, JSON.stringify(jar));
      return Object.keys(box);
    },
  };
}

export async function http(root: string, cfg: TripwireConfig, method: string, url: string, opts: { body?: string; headers?: string[]; save?: string; out?: string; session?: string }) {
  const allow = assertAllowed(url, cfg);
  const m = method.toUpperCase();
  if (allow.target?.env === "production" && !["GET", "HEAD", "OPTIONS"].includes(m)) {
    throw new Error(`BLOCKED: ${m} requests are not allowed on production targets.`);
  }
  await rateLimit(root, url, cfg.rateLimitPerSecond ?? 5);
  const headers: Record<string, string> = {};
  for (const h of opts.headers ?? []) { const i = h.indexOf(":"); headers[h.slice(0, i).trim().toLowerCase()] = h.slice(i + 1).trim(); }
  if (opts.body && !headers["content-type"]) headers["content-type"] = "application/json";
  const jar = opts.session ? sessionJar(opts.out, opts.session) : undefined;
  const origin = new URL(url).origin;
  if (jar && !headers.cookie && jar.header(origin)) headers.cookie = jar.header(origin);
  const t0 = performance.now();
  const res = await fetch(url, { method: m, headers, body: opts.body, redirect: "manual" });
  const cookieNames = jar ? jar.take(origin, res.headers.getSetCookie()) : undefined;
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch {}
  const out = {
    request: { method: m, url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, /cookie|authorization/.test(k) ? "[redacted]" : v])), body: opts.body ? "[sent]" : undefined },
    status: res.status, ms,
    headers: Object.fromEntries([...res.headers].filter(([k]) => /content-type|location|set-cookie|cache-control|strict-transport|content-security|x-frame|x-content-type|referrer-policy/.test(k)).map(([k, v]) => [k, k === "set-cookie" ? v.replace(/=([^;]+)/, "=[redacted]") : v])),
    body: typeof body === "string" ? body.slice(0, 4000) : body,
    ...(jar ? { session: `${opts.session}: ${cookieNames!.length ? `holds ${cookieNames!.join(", ")}` : "no cookies yet"} (values stay out of the output)` } : {}),
  };
  if (opts.save && opts.out) {
    mkdirSync(join(opts.out, "evidence"), { recursive: true });
    writeFileSync(join(opts.out, "evidence", `${opts.save}.http.json`), JSON.stringify(out, null, 2));
    (out as Record<string, unknown>).saved = `evidence/${opts.save}.http.json`;
  }
  return out;
}

// ---------- crawl ----------
export async function crawl(root: string, cfg: TripwireConfig, start: string, depth = 2, max = 60, cookie?: string) {
  assertAllowed(start, cfg);
  const seen = new Map<string, { status: number; title: string; forms: number; inputs: string[]; depth: number }>();
  let frontier = [new URL(start).href];
  for (let d = 0; d <= depth && frontier.length; d++) {
    const next: string[] = [];
    for (const url of frontier) {
      if (seen.has(url) || seen.size >= max) continue;
      if (!checkUrl(url, cfg).allowed) continue;
      await rateLimit(root, url, cfg.rateLimitPerSecond ?? 5);
      const res = await fetch(url, { redirect: "follow", headers: cookie ? { cookie } : {} });
      const html = (res.headers.get("content-type") ?? "").includes("html") ? await res.text() : "";
      const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? "";
      const inputs = [...html.matchAll(/<input[^>]*name="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
      seen.set(url, { status: res.status, title, forms: (html.match(/<form/gi) ?? []).length, inputs, depth: d });
      for (const m of html.matchAll(/href="([^"#]+)"/gi)) {
        try {
          const u = new URL(m[1], url);
          u.hash = "";
          if (checkUrl(u.href, cfg).allowed && !/\.(css|js|svg|png|jpe?g|ico)$/i.test(u.pathname)) next.push(u.href);
        } catch {}
      }
    }
    frontier = next;
  }
  return [...seen.entries()].map(([url, v]) => ({ route: new URL(url).pathname + new URL(url).search, ...v }));
}

export const fileExists = existsSync;

// ---------- lang ----------
/** Same check as lang.check in App mode: Sinhala or Tamil, measured by code and read by Gemini. */
export async function lang(root: string, cfg: TripwireConfig, url: string, opts: { lang: string; compare?: string; viewport?: string; out?: string; label?: string; steps?: string }) {
  assertAllowed(url, cfg);
  if (opts.lang !== "si" && opts.lang !== "ta") throw new Error("--lang takes si (Sinhala) or ta (Tamil).");
  if (opts.compare) assertAllowed(new URL(opts.compare, url).href, cfg);
  const core = await import("@tripwire/core");
  const { chromium } = await import("playwright");
  const [w, h] = (opts.viewport ?? "1440x900").split("x").map(Number);
  const { browser, guard } = await guardedChromium(chromium, cfg);
  try {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    await context.route("**/*", (route) => (checkUrl(route.request().url(), cfg).allowed || route.request().url().startsWith("data:") ? route.continue() : route.abort()));
    const page = await context.newPage();
    const failed: string[] = [];
    page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    await page.goto(url, { waitUntil: "networkidle" });
    const dialogs = await runSteps(page, opts.steps, url, cfg);
    await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => true);
    const scan = await page.evaluate(core.langScan, opts.lang as "si" | "ta");
    const label = opts.label ?? `lang-${new URL(url).pathname.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}-${opts.lang}-${w}`;
    const shotDir = opts.out ?? (await import("node:os")).tmpdir();
    mkdirSync(join(shotDir, "evidence"), { recursive: true });
    const shot = join(shotDir, "evidence", `${label}.png`);
    await page.screenshot({ path: shot, fullPage: true });
    let english: string[] | undefined;
    if (opts.compare) {
      const other = await context.newPage();
      await other.goto(new URL(opts.compare, url).href, { waitUntil: "domcontentloaded" });
      english = (await other.evaluate(() => document.body.innerText)).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 300);
      await other.close();
    }
    const judge = core.langJudgeProvider();
    let judged: import("@tripwire/core").LangCheckResult["judged"];
    if (!judge) judged = { skipped: "Gemini is not set up (GEMINI_API_KEY or Vertex AI), so only the measured checks ran. Judge meaning and naturalness yourself and mark those findings needs_review." };
    else {
      try { judged = await core.judgeLanguage(judge, scan, { screenshot: shot, english }); }
      catch (e) { judged = { skipped: `The language judge did not answer: ${(e as Error).message.slice(0, 200)}` }; }
    }
    const result = core.langResult(scan, judged);
    const json = core.writeLangEvidence(opts.out, label, result, scan);
    return { ...result, ...(failed.length ? { failedRequests: failed.slice(0, 20) } : {}), ...(dialogs.length ? { dialogs } : {}), saved: opts.out ? [`evidence/${label}.png`, ...(json ? [json] : [])] : [] };
  } finally { await browser.close(); await guard.close(); }
}
