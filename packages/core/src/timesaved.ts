// Time saved, measured: the checks a run actually did, priced at the minutes a manual tester
// would need for each (playbooks/hand-testing-times.md, a file anyone can read and edit),
// against the time Tripwire took and what the run cost on Gemini.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boardState, readBoard } from "./board.ts";

export interface HandTime { key: string; minutes: number; counted: string; why: string }
export interface TimeSavedRow { key: string; counted: string; count: number; minutes: number; each: number }
export interface TimeSaved {
  bugs: number; findings: number;
  rows: TimeSavedRow[];
  handMinutes: number;
  tripwireMinutes: number | null;
  /** How many times faster than by hand, when both times are known. */
  faster: number | null;
  geminiUsd: number | null; totalUsd: number | null;
  source: string;
  notes: string[];
}

export const HAND_TIMES_FILE = "hand-testing-times.md";
const BUNDLED = join(import.meta.dirname, "..", "..", "..", "playbooks", HAND_TIMES_FILE);

/** Reads the hand-testing table: the project's own copy if it has one, else Tripwire's. */
export function loadHandTimes(root?: string): { times: HandTime[]; file: string } {
  const own = root ? join(root, "playbooks", HAND_TIMES_FILE) : "";
  const file = own && existsSync(own) ? own : BUNDLED;
  const times: HandTime[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length !== 4 || !/^[a-z0-9-]+$/.test(cells[0])) continue;
    const minutes = Number(cells[1]);
    if (!Number.isFinite(minutes) || minutes < 0) continue;
    times.push({ key: cells[0], minutes, counted: cells[2], why: cells[3] });
  }
  return { times, file };
}

const TOOL_KEY: Record<string, string> = {
  "browser.open": "page", "browser.goto": "page", "browser.reload": "page", "browser.back": "page",
  "browser.click": "action", "browser.fill": "action", "browser.select": "action", "browser.press": "action", "browser.hover": "action", "browser.scroll": "action",
  "browser.snapshot": "look", "browser.console": "look", "browser.network": "look",
  "browser.screenshot": "screenshot", "api.request": "api-call", "a11y.scan": "a11y", "layout.check": "layout", "lang.check": "language",
  "perf.lighthouse": "performance", "crawl.sitemap": "crawl", "verify.secondEngine": "second-engine",
  "findings.review": "re-check", "findings.attack": "re-check", "findings.judge": "re-check",
};

const readJson = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return undefined; } };

/** Counts the run's checks and prices them. Works on App mode runs (step log) and Claude Code runs (evidence and board). */
export function timeSaved(dir: string, root?: string): TimeSaved {
  const { times, file } = loadHandTimes(root);
  const counts = new Map<string, number>();
  const add = (k: string, n = 1) => counts.set(k, (counts.get(k) ?? 0) + n);
  const notes: string[] = [];
  const steps = join(dir, "steps.jsonl");
  const evidence = join(dir, "evidence");
  const files = existsSync(evidence) ? readdirSync(evidence) : [];
  if (existsSync(steps)) {
    for (const line of readFileSync(steps, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { const s = JSON.parse(line) as { tool?: string; ok?: boolean }; const k = s.ok && s.tool ? TOOL_KEY[s.tool] : undefined; if (k) add(k); } catch { /* partial line */ }
    }
  } else {
    // Claude Code mode keeps no step log: count what the run left behind instead.
    add("screenshot", files.filter((f) => /\.png$/i.test(f) && !/-layout\.png$/i.test(f)).length);
    add("layout", files.filter((f) => f.endsWith(".layout.json")).length);
    add("language", files.filter((f) => f.endsWith(".lang.json")).length);
    add("a11y", files.filter((f) => /a11y.*\.json$/i.test(f)).length);
    const challenges = existsSync(join(dir, "challenges.jsonl")) ? readFileSync(join(dir, "challenges.jsonl"), "utf8").split("\n").filter((l) => /"kind":"(attack|verdict)"/.test(l)).length : 0;
    add("re-check", boardState(dir).filter((f) => f.reviewedBy).length + challenges);
    notes.push("This run kept no step log (Claude Code mode), so page visits and clicks are not counted and the hand-testing time is low.");
  }
  // Findings filed: first posts only, not updates.
  const posts = readBoard(dir).filter((e) => !e.updates);
  add("bug-report", posts.length);
  const clips = readJson(join(evidence, "clips", "clips.json"))?.clips?.length ?? 0;
  add("clip", clips);
  if (existsSync(join(dir, "plan.md")) || existsSync(join(dir, "plan.json"))) add("plan");
  if (existsSync(join(dir, "report.md"))) add("report");

  const rows: TimeSavedRow[] = times.filter((t) => counts.get(t.key)).map((t) => ({ key: t.key, counted: t.counted, count: counts.get(t.key)!, each: t.minutes, minutes: Math.round(counts.get(t.key)! * t.minutes * 10) / 10 }));
  const handMinutes = Math.round(rows.reduce((n, r) => n + r.minutes, 0));
  const run = readJson(join(dir, "run.json")) ?? {};
  const start = Date.parse(run.startedAt ?? ""), end = Date.parse(run.endedAt ?? "");
  const tripwireMinutes = Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 600) / 100 : null;
  const agents = (run.cost?.agents ?? []) as { byModel?: Record<string, { costUsd: number | null }> }[];
  let gemini: number | null = 0, any = false;
  for (const a of agents) for (const [m, s] of Object.entries(a.byModel ?? {})) if (m.startsWith("google:")) { any = true; gemini = gemini === null || s.costUsd === null ? null : gemini + s.costUsd; }
  const board = boardState(dir).filter((f) => !f.duplicateOf);
  return {
    bugs: board.filter((f) => f.type === "bug").length, findings: board.length,
    rows, handMinutes, tripwireMinutes,
    faster: tripwireMinutes && handMinutes ? Math.round((handMinutes / tripwireMinutes) * 10) / 10 : null,
    geminiUsd: any && gemini !== null ? Math.round(gemini * 10000) / 10000 : null,
    totalUsd: typeof run.cost?.totalUsd === "number" ? run.cost.totalUsd : null,
    source: file.replace(/\\/g, "/").split("/").slice(-2).join("/"),
    notes,
  };
}

/** Writes time-saved.json into the run folder and returns it. */
export function writeTimeSaved(dir: string, root?: string): TimeSaved {
  const t = timeSaved(dir, root);
  writeFileSync(join(dir, "time-saved.json"), JSON.stringify(t, null, 2));
  return t;
}

/** "15 h 20 min" */
export function hoursText(min: number): string {
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}
