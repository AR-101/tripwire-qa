// The quick check: everything Tripwire can find on a site with code alone. No model, no spend,
// the same answer every time. It opens pages in the guarded browser and looks for
//   - pages that do not load, and links that lead to a page that is not there
//   - images that do not show
//   - accessibility problems (axe-core, serious and critical)
//   - controls a person cannot reach on a phone
// Every finding goes on the board with evidence, so the report, the bug files, the Fix Guide and
// the fix prompt all work on a quick check the same way they do on a team run.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { TripwireConfig } from "./config.ts";
import { boardState, postFinding } from "./board.ts";
import { startRun } from "./runner.ts";
import { BrowserSession } from "./tools/browser.ts";
import { layoutCheck, type LayoutIssue } from "./tools/layout.ts";

export interface SiteCheckOptions {
  root: string;
  cfg: TripwireConfig;
  /** Where to start. The first target when left out. */
  url?: string;
  /** How many pages to open in the browser (links are followed from the start page). */
  maxPages?: number;
  /** How many link targets to test for "page not there". */
  maxLinks?: number;
  /** Also check the phone layout at 375x812. */
  phone?: boolean;
  onProgress?: (line: string) => void;
  signal?: AbortSignal;
}

export interface SiteCheckResult {
  runId: string;
  dir: string;
  target: string;
  verdict: "Ready" | "Ready with risks" | "Not ready";
  pages: { url: string; title: string; ok: boolean }[];
  linksTested: number;
  findings: { id: string; type: string; severity?: string; title: string; page?: string }[];
  counts: { High: number; Medium: number; Low: number };
  seconds: number;
  notChecked: string[];
}

const sig = (html: string) => createHash("sha1").update(html.replace(/\s+/g, " ").trim()).digest("hex");
const titleOf = (html: string) => /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
const slug = (u: string) => (new URL(u).pathname.replace(/^\/|\/$/g, "").replace(/[^\w.-]+/g, "-").slice(0, 40) || "home");
const rel = (u: string) => { const x = new URL(u); return `${x.pathname}${x.search}`; };
const list = (items: string[], max = 6) => items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;

/** Scrolls through the page like a reader, so lazy images load and scroll animations play, then returns to the top. */
async function readThrough(page: Page) {
  await page.evaluate(async () => {
    const step = Math.max(300, Math.round(innerHeight * 0.7));
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => setTimeout(r, 500));
  }).catch(() => {});
}

/** Layout problems that are there both at the end of the page and back at the top: a scroll animation in mid-flight is not a bug. */
async function steadyLayout(page: Page): Promise<LayoutIssue[]> {
  const atBottom = (await page.evaluate(layoutCheck, null)).issues;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  const atTop = (await page.evaluate(layoutCheck, null)).issues;
  const key = (i: LayoutIssue) => `${i.issue}|${i.element}`;
  const bottom = new Set(atBottom.map(key));
  return atTop.filter((i) => bottom.has(key(i)));
}

export async function siteCheck(o: SiteCheckOptions): Promise<SiteCheckResult> {
  const t0 = Date.now();
  const say = o.onProgress ?? (() => {});
  const start = new URL(o.url ?? o.cfg.targets[0].url).href;
  const maxPages = Math.min(Math.max(o.maxPages ?? 8, 1), 40);
  const maxLinks = Math.min(Math.max(o.maxLinks ?? 250, 1), 1000);
  const run = startRun(o.root, o.cfg, { kind: "check", mode: "check", target: start, challenge: "off" });
  const env = run.guard.url(start);
  o.signal?.addEventListener("abort", () => { void run.kill.kill("stopped"); }, { once: true });
  const origin = new URL(start).origin;
  const evidence = join(run.dir, "evidence");
  mkdirSync(evidence, { recursive: true });
  const save = (name: string, data: unknown) => { const p = `evidence/check-${name}.json`; writeFileSync(join(run.dir, p), JSON.stringify(data, null, 2)); return p; };
  const get = async (url: string) => {
    run.guard.url(url);
    await run.rate.take(url, run.guard.ratePerSecond(env), run.kill.signal);
    const res = await fetch(url, { redirect: "follow", signal: run.kill.signal });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, type, html: type.includes("html") ? await res.text() : "", final: res.url };
  };

  // Some servers answer every unknown address with the home page and status 200. Learn what that
  // looks like, so "the page is not there" is judged by content, not only by the status code.
  let softMiss: string | undefined;
  try { const probe = await get(`${origin}/tripwire-check-missing-${Date.now()}.html`); if (probe.status === 200 && probe.html) softMiss = sig(probe.html); } catch { /* no probe, status codes only */ }
  const home = await get(start).catch(() => undefined);
  // When the server's answer for an unknown address IS the home page, the home page's own addresses are not dead links.
  const isHome = (url: string) => /^\/(index\.html?)?$/i.test(new URL(url).pathname) || rel(url) === rel(start);
  const missing = (r: { status: number; html: string }, url: string) => r.status >= 400 || (!!softMiss && !!r.html && sig(r.html) === softMiss && !(home && sig(home.html) === softMiss && isHome(url)));

  const session = new BrowserSession({ agentId: "check", runDir: run.dir, guard: run.guard, rate: run.rate, kill: run.kill });
  const pages: SiteCheckResult["pages"] = [];
  const queue = [start];
  const seen = new Set<string>();
  const linkedFrom = new Map<string, Set<string>>();
  const brokenImages = new Map<string, { srcs: string[]; shot: string }>();
  const a11y = new Map<string, { impact: string; help: string; pages: Set<string>; example: string; evidence: string[] }>();
  const layout = new Map<string, { issues: LayoutIssue[]; evidence: string[] }>();
  const failed: { url: string; why: string }[] = [];

  try {
    while (queue.length && pages.length < maxPages) {
      const url = queue.shift()!;
      if (seen.has(url)) continue;
      seen.add(url);
      run.kill.check();
      const name = slug(url);
      // A page that is not there is a dead link (reported below), not a page to check.
      if (url !== start) { const pre = await get(url).catch(() => undefined); if (!pre || missing(pre, url) || !pre.html) continue; }
      say(`page ${pages.length + 1} of up to ${maxPages}: ${rel(url)}`);
      try {
        if (!session.page) await session.open(url, "chromium", "1440x900");
        else { await run.rate.take(url, run.guard.ratePerSecond(env), run.kill.signal); await session.page.setViewportSize({ width: 1440, height: 900 }); await session.page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 }); }
        const page = session.requirePage();
        await page.waitForLoadState("load", { timeout: 8_000 }).catch(() => {});
        await page.waitForTimeout(1200);
        await readThrough(page);
        const found = await page.evaluate(() => ({
          title: document.title,
          links: [...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href),
          images: [...document.querySelectorAll("img")].filter((i) => i.getAttribute("src")).map((i) => ({ src: i.currentSrc || i.src, alt: i.alt, ok: i.complete && i.naturalWidth > 0 })),
        }));
        pages.push({ url, title: found.title, ok: true });
        for (const href of found.links) {
          let u: URL;
          try { u = new URL(href); } catch { continue; }
          if (u.origin !== origin || !/^https?:$/.test(u.protocol)) continue;
          u.hash = "";
          if (/\.(pdf|zip|png|jpe?g|webp|gif|svg|mp4|webm|mp3|css|js|ico|woff2?)$/i.test(u.pathname)) continue;
          if (!linkedFrom.has(u.href)) linkedFrom.set(u.href, new Set());
          linkedFrom.get(u.href)!.add(rel(url));
          if (!seen.has(u.href) && !queue.includes(u.href)) queue.push(u.href);
        }
        const bad = [...new Set(found.images.filter((i) => !i.ok).map((i) => i.src))];
        if (bad.length) brokenImages.set(url, { srcs: bad, shot: await session.screenshot(`${name}-images`, true) });

        const { AxeBuilder } = await import("@axe-core/playwright");
        const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze().catch(() => undefined);
        const serious = (res?.violations ?? []).filter((v) => v.impact === "serious" || v.impact === "critical");
        if (serious.length) {
          const file = save(`${name}-a11y`, serious.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 200), why: n.failureSummary })) })));
          for (const v of serious) {
            const e = a11y.get(v.id) ?? { impact: v.impact!, help: v.help, pages: new Set<string>(), example: v.nodes[0]?.target.join(" ") ?? "", evidence: [] };
            if (v.impact === "critical") e.impact = "critical";
            e.pages.add(rel(url));
            if (e.evidence.length < 4) e.evidence.push(file);
            a11y.set(v.id, e);
          }
        }

        if (o.phone !== false) {
          await page.setViewportSize({ width: 375, height: 812 });
          await page.waitForTimeout(900);
          await readThrough(page);
          const issues = await steadyLayout(page);
          if (issues.length) layout.set(url, { issues, evidence: [save(`${name}-layout-375`, issues), await session.screenshot(`${name}-phone`)] });
        }
      } catch (e) {
        if (run.kill.killed) throw e;
        const why = (e as Error).message.split("\n")[0];
        failed.push({ url, why });
        pages.push({ url, title: "", ok: false });
      }
    }
  } finally {
    await session.close().catch(() => {});
  }

  // Links: every same-site address the opened pages point at, fetched twice before it is called dead.
  const targets = [...linkedFrom.keys()].slice(0, maxLinks);
  say(`testing ${targets.length} links`);
  const dead: { url: string; status: number; title: string; from: string[]; evidence: string }[] = [];
  for (const url of targets) {
    run.kill.check();
    try {
      const a = await get(url);
      if (!missing(a, url)) continue;
      const b = await get(url);
      if (!missing(b, url)) continue;
      dead.push({ url, status: b.status, title: titleOf(b.html), from: [...linkedFrom.get(url)!], evidence: save(`dead-${slug(url)}`, { url, status: b.status, contentType: b.type, title: titleOf(b.html), sameAsUnknownAddress: !!softMiss && sig(b.html) === softMiss, linkedFrom: [...linkedFrom.get(url)!] }) });
    } catch { /* an address the guard refuses is not this check's business */ }
  }

  // ---------- findings ----------
  const where = `${env}, chromium`;
  const post = (f: Record<string, unknown>) => postFinding(run.dir, { agent: "check", reproduced: "yes", ...f });
  for (const f of failed) post({
    type: "observation", severity: "High", priority: "P1", title: `The page ${rel(f.url)} did not load`, page: rel(f.url),
    stepsToReproduce: [`Open ${rel(f.url)}`], expected: "The page loads.", actual: f.why, environment: `${where}, 1440x900`,
  });
  for (const d of dead) post({
    type: "bug", severity: "Medium", priority: "P3", page: d.from[0], element: `link to ${rel(d.url)}`,
    title: `Link to ${rel(d.url)} leads to a page that is not there`.slice(0, 140),
    stepsToReproduce: [`Open ${d.from[0]}`, `Follow the link to ${rel(d.url)}`],
    expected: "The link opens its own page.",
    actual: d.status >= 400 ? `The server answers ${d.status}.` : `The server answers 200 with the same page it gives for any unknown address${d.title ? ` (title "${d.title}")` : ""}, so the visitor lands somewhere else.`,
    environment: `${where}, 1440x900`, evidence: [{ kind: "http", path: d.evidence, caption: `Fetched twice. Linked from: ${list(d.from)}` }],
    fixHint: `Where to look: the link to ${rel(d.url)} on ${list(d.from)}. Suggested change: correct the address to the page that exists, or remove the link. Confidence: high`,
  });
  for (const [url, b] of brokenImages) post({
    type: "bug", severity: "Medium", priority: "P2", page: rel(url), element: `${b.srcs.length} image${b.srcs.length === 1 ? "" : "s"}`,
    title: `${b.srcs.length} image${b.srcs.length === 1 ? " does" : "s do"} not show on ${rel(url)}`.slice(0, 140),
    stepsToReproduce: [`Open ${rel(url)}`, "Scroll through the whole page"],
    expected: "Every image on the page shows.",
    actual: `These do not load: ${list(b.srcs.map((s) => { try { return decodeURIComponent(rel(s)); } catch { return s; } }), 8)}.`,
    environment: `${where}, 1440x900`, evidence: [{ kind: "screenshot", path: b.shot, caption: "The page after scrolling through it" }],
    fixHint: "Where to look: the image addresses listed above. Suggested change: check each file exists at that address; correct the address or add the file. Confidence: medium",
  });
  for (const [id, v] of a11y) post({
    type: "bug", severity: v.impact === "critical" ? "Medium" : "Low", priority: v.impact === "critical" ? "P2" : "P3", page: [...v.pages][0], element: v.example,
    title: `Accessibility: ${v.help}`.slice(0, 140),
    stepsToReproduce: [`Open ${[...v.pages][0]}`, `Run an accessibility scan (axe rule "${id}")`],
    expected: `The page passes the rule "${id}" (WCAG 2.1 A and AA).`,
    actual: `The rule fails (${v.impact}) on ${v.pages.size} page${v.pages.size === 1 ? "" : "s"}: ${list([...v.pages])}. First element: ${v.example}`,
    environment: `${where}, 1440x900`, evidence: v.evidence.map((p) => ({ kind: "scan", path: p, caption: `axe-core results, rule ${id}` })),
    fixHint: `Where to look: the element ${v.example} (the scan file lists every element). Suggested change: ${v.help}. Confidence: medium`,
  });
  for (const [url, l] of layout) post({
    type: "bug", severity: "Medium", priority: "P2", page: rel(url), element: l.issues[0].element,
    title: `On a phone, ${l.issues.length} control${l.issues.length === 1 ? "" : "s"} on ${rel(url)} cannot be reached`.slice(0, 140),
    stepsToReproduce: [`Open ${rel(url)} at 375x812`, "Scroll through the page and back to the top"],
    expected: "Every control is fully visible and can be tapped.",
    actual: l.issues.slice(0, 6).map((i) => `${i.element} ${i.detail}`).join("; "),
    environment: `${where}, 375x812`,
    evidence: [{ kind: "scan", path: l.evidence[0], caption: "Layout check, the same at the end of the page and at the top" }, { kind: "screenshot", path: l.evidence[1], caption: "Phone view" }],
    fixHint: `Where to look: the styles for ${l.issues[0].element} at phone width. Suggested change: let its container grow or wrap so nothing is clipped or pushed off the screen. Confidence: medium`,
  });

  const board = boardState(run.dir);
  const counts = { High: 0, Medium: 0, Low: 0 };
  for (const f of board) if (f.severity && f.severity in counts && !f.duplicateOf) counts[f.severity as keyof typeof counts]++;
  const verdict = failed.length || counts.High ? "Not ready" : board.some((f) => f.type === "bug") ? "Ready with risks" : "Ready";
  const notChecked = [
    ...(queue.length ? [`${queue.length} more page${queue.length === 1 ? "" : "s"} were found but not opened (the limit was ${maxPages})`] : []),
    ...(linkedFrom.size > targets.length ? [`${linkedFrom.size - targets.length} links were not tested (the limit was ${maxLinks})`] : []),
    "forms, sign-in, buying and anything that needs judgement: a quick check only looks, it does not use the product",
    "links that leave the site", "Firefox and Safari",
  ];
  const seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(join(run.dir, "report.md"), [
    `# Quick check: ${o.cfg.name}`, "",
    `Target: ${start} (${env}). Checked by code alone: no AI model was used. ${pages.length} page${pages.length === 1 ? "" : "s"} opened, ${targets.length} links tested, in ${seconds}s.`, "",
    "## Verdict", `**${verdict}.** ${board.filter((f) => f.type === "bug").length} problem${board.filter((f) => f.type === "bug").length === 1 ? "" : "s"} found: ${counts.High} High, ${counts.Medium} Medium, ${counts.Low} Low.`, "",
    "## What was checked", "- every opened page loads", "- links to other pages of the site lead to a real page", "- images show", "- accessibility (axe-core, serious and critical issues)", ...(o.phone !== false ? ["- controls can be reached on a phone (375x812)"] : []), "",
    "## Pages opened", ...pages.map((p) => `- ${rel(p.url)}${p.title ? `: ${p.title}` : ""}${p.ok ? "" : " (did not load)"}`), "",
    "## Not checked", ...notChecked.map((n) => `- ${n}`), "",
  ].join("\n"));
  const metaFile = join(run.dir, "run.json");
  writeFileSync(metaFile, JSON.stringify({ ...JSON.parse(readFileSync(metaFile, "utf8")), status: "finished", endedAt: new Date().toISOString(), verdict, pagesOpened: pages.length, linksTested: targets.length }, null, 2));
  return {
    runId: run.id, dir: run.dir, target: start, verdict, pages, linksTested: targets.length, counts, seconds, notChecked,
    findings: board.filter((f) => !f.duplicateOf).map((f) => ({ id: f.id, type: f.type, severity: f.severity, title: f.title, page: f.page })),
  };
}
