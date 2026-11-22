// The developer handoff pack: one zip with everything a developer needs to start fixing, and
// nothing they don't. The report (PDF, HTML, Markdown), one file per bug, the bug clips, the
// evidence the bugs point at, the session videos the clips came from and the Playwright traces.
// Agent logs (steps.jsonl, events.jsonl, agents/*.json) stay in the run folder.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { boardState } from "./board.ts";
import { collectBugs, listTraces, SAFE_EVIDENCE, type Feedback } from "./bugfile.ts";
import { readClips } from "./clips.ts";
import { writeZip, type ZipEntry } from "./zip.ts";

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "run";

/** File name for a run's pack (and the dashboard's download name). */
export function packName(dir: string, traces = true) {
  const run = (() => { try { return JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as { id?: string; project?: string }; } catch { return {}; } })();
  const id = run.id ?? dir.split(/[\\/]/).pop() ?? "run";
  return `tripwire-${slug(run.project ?? "")}-${id}${traces ? "" : "-no-traces"}.zip`;
}

export interface PackOptions {
  /** Where to write the zip. Default: <run>/<packName>. */
  out?: string;
  /** Playwright traces record everything, test-account logins included. Default true. */
  traces?: boolean;
  feedback?: Feedback;
}

/** What goes in, as archive paths relative to the pack's top folder. Exported for tests and the dashboard. */
export function packContents(dir: string, opts: PackOptions = {}) {
  const withTraces = opts.traces !== false;
  const files = new Set<string>();
  const add = (p: string | undefined) => { if (p && SAFE_EVIDENCE.test(p) && existsSync(join(dir, p)) && statSync(join(dir, p)).isFile()) files.add(p); };
  for (const top of ["report.pdf", "report.html", "report.md", "coverage.md", "plan.md"]) if (existsSync(join(dir, top))) files.add(top);
  if (existsSync(join(dir, "bugs"))) for (const f of readdirSync(join(dir, "bugs")).filter((n) => /^F-\d{3,}\.md$/.test(n))) files.add(`bugs/${f}`);
  const clips = readClips(dir);
  const bugs = collectBugs(dir, { feedback: opts.feedback, clips });
  const board = boardState(dir);
  const wanted = new Set([...bugs.map((b) => b.finding.id), ...board.filter((f) => f.type === "needs_review" && !f.duplicateOf).map((f) => f.id)]);
  // Evidence of each bug and each finding waiting for review, plus what their duplicates gathered.
  for (const f of board) if (wanted.has(f.id) || (f.duplicateOf && wanted.has(f.duplicateOf))) for (const e of f.evidence ?? []) add(e.path);
  for (const c of clips) if (wanted.has(c.findingId)) { add(c.file); add(c.poster); add(c.source); }
  let traces = 0;
  if (withTraces) {
    const picked = new Set(bugs.flatMap((b) => b.traces.map((t) => t.path)));
    // Findings waiting for review have no trace picked for them: take their finders' traces.
    const reviewAgents = new Set(board.filter((f) => f.type === "needs_review" && !f.duplicateOf).flatMap((f) => (f.agents ?? [f.agent]).filter((a) => a !== "lead")));
    for (const t of listTraces(dir)) if (reviewAgents.has(t.agent)) picked.add(t.path);
    for (const p of picked) { add(p); traces++; }
  } else {
    for (const p of [...files]) if (/-trace-\d+\.zip$/.test(p)) files.delete(p);
  }
  return { files: [...files].sort(), bugs, traces, withTraces };
}

function readme(dir: string, c: ReturnType<typeof packContents>) {
  const run = (() => { try { return JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as Record<string, any>; } catch { return {}; } })();
  const sev = ["Critical", "High", "Medium", "Low"].map((s) => [s, c.bugs.filter((b) => b.status !== "Not a bug" && b.finding.severity === s).length] as const).filter(([, n]) => n);
  const confirmed = c.bugs.filter((b) => b.status !== "Not a bug").length;
  const has = (p: string) => c.files.includes(p);
  return [
    "Tripwire QA handoff pack",
    "========================",
    "",
    `Project: ${run.project ?? "unknown"}`,
    `Run: ${run.id ?? ""} (${run.kind ?? "full"} run, ${run.mode === "app" ? "App mode" : "Claude Code mode"})${run.target ? `, target ${run.target}` : ""}`,
    `Verdict: ${run.verdict ?? "not set"}`,
    `Confirmed bugs: ${confirmed}${sev.length ? ` (${sev.map(([s, n]) => `${n} ${s.toLowerCase()}`).join(", ")})` : ""}`,
    "",
    "Start here",
    ...(has("report.pdf") ? ["  report.pdf      The full report. Its links open the files in this folder."] : []),
    ...(has("report.html") ? ["  report.html     The same report for a browser, with the bug clips playing inline."] : []),
    "  bugs/           One Markdown file per confirmed bug: steps, expected, actual, evidence and a Fix guide.",
    "  evidence/clips/ A short clip per bug, cut down to the reproduction.",
    "",
    "Also inside",
    "  evidence/       The screenshots, network and console logs the bugs point at, and the full",
    "                  session videos the clips were cut from.",
    ...(c.withTraces && c.traces ? ["  evidence/*-trace-*.zip  Playwright traces. Open one with: npx playwright show-trace <file>"] : []),
    "  report.md, plan.md, coverage.md  The report, the test plan and the coverage matrix as Markdown.",
    "",
    "Good to know",
    ...(c.withTraces && c.traces
      ? ["  - The traces record everything the test browser did, including the test-account logins typed",
        "    during the run. Share this pack only with people who may see those test accounts."]
      : ["  - Traces were left out of this pack. Trace links in the report point at files that are not here."]),
    "  - Screenshots and videos show whatever was on the test site's screens, test data included.",
    "  - The agents' own logs (steps.jsonl, events.jsonl, agents/) are not in the pack; they stay in the run folder.",
    "",
    `Made by Tripwire QA on ${new Date().toISOString().slice(0, 10)}.`,
    "",
  ].join("\r\n");
}

/** Writes the handoff zip and returns where it went and what is inside. */
export function buildHandoffPack(dir: string, opts: PackOptions = {}) {
  const c = packContents(dir, opts);
  const top = packName(dir, c.withTraces).replace(/\.zip$/, "");
  const out = opts.out ?? join(dir, `${top}.zip`);
  const entries: ZipEntry[] = [{ name: `${top}/README.txt`, data: readme(dir, c) }, ...c.files.map((f) => ({ name: `${top}/${f}`, file: join(dir, f) }))];
  const r = writeZip(out, entries);
  return { file: out, name: `${top}.zip`, files: r.files, bytes: r.bytes, traces: c.traces, bugs: c.bugs.length };
}
