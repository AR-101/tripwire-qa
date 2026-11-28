// The fix prompt: a run's confirmed bugs written as one message a person can paste into any
// AI coding tool (Claude Code, Cursor, Codex, Gemini and so on) that has the project open.
// It carries only what Tripwire observed: steps, expected, actual, the Fix Guide and where the
// evidence is. It asks for small, checkable fixes and for anything that needs the owner's
// content to be listed, not invented.
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { collectBugs, type BugContext } from "./bugfile.ts";
import { openCodeMap, routeLabel, type CodeMap } from "./codegraph.ts";

export interface FixPromptOptions {
  /** Only these finding ids (F-001 ...). Every confirmed bug when left out. */
  ids?: string[];
  /** Leave out bugs below this severity. */
  minSeverity?: "Critical" | "High" | "Medium" | "Low";
  /** Where to look for a CodeGraph map of the code. The run folder and its parents when left out. */
  codeDir?: string;
  /** false: do not read a CodeGraph map at all. */
  codeMap?: boolean;
}

const RANK = { Critical: 0, High: 1, Medium: 2, Low: 3 } as const;
const one = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim();

/** The files that serve a bug's page, from the code map, as one line. Empty when the map does not know the page. */
export function servingLine(map: CodeMap, page: string | undefined, rel: (p: string) => string): string {
  if (!page) return "";
  const hits = map.serving(page);
  if (!hits.length) return "";
  const parts = hits.map((h) => `\`${rel(h.route.file)}:${h.route.line}\` (${routeLabel(h.route)})${h.handlers.length ? `, handled by ${h.handlers.map((n) => `\`${n.name}\` at \`${rel(n.file)}:${n.line}\``).join(", ")}` : ""}`);
  return `Code that serves this page (from the CodeGraph map of this project, check it): ${parts.join("; ")}`;
}

function bugBlock(b: BugContext, dir: string, serving = ""): string {
  const f = b.finding;
  const evidence = (f.evidence ?? []).map((e) => `  - ${e.kind}: ${join(dir, e.path).replace(/\\/g, "/")}${e.caption ? ` (${one(e.caption)})` : ""}`);
  return [
    `### ${f.id}: ${one(f.title)}`,
    `Severity: ${f.severity ?? "not set"}${f.priority ? `, priority ${f.priority}` : ""}. Page: ${one(f.page) || "not recorded"}.${f.element ? ` Element: ${one(f.element)}.` : ""} Seen on: ${b.environment || "not recorded"}.`,
    "Steps to reproduce:",
    ...(f.stepsToReproduce ?? []).map((s, i) => `  ${i + 1}. ${one(s)}`),
    `Expected: ${one(f.expected)}`,
    `Actual: ${one(f.actual)}`,
    `Where to look (confidence ${b.guide.confidence}): ${one(b.guide.whereToLook)}`,
    ...(b.guide.why ? [`Likely why: ${one(b.guide.why)}`] : []),
    ...(b.guide.suggestedChange ? [`Suggested change: ${one(b.guide.suggestedChange)}`] : []),
    ...(serving ? [serving] : []),
    `How to retest: ${one(b.guide.retest)}`,
    ...(evidence.length ? ["Evidence files on this computer:", ...evidence] : []),
  ].join("\n");
}

/** The bugs of a run that a fix prompt covers: confirmed, not duplicates, not marked "Not a bug". */
export function fixableBugs(dir: string, o: FixPromptOptions = {}): BugContext[] {
  const floor = RANK[o.minSeverity ?? "Low"];
  return collectBugs(dir)
    .filter((b) => b.status !== "Not a bug")
    .filter((b) => !o.ids?.length || o.ids.includes(b.finding.id))
    .filter((b) => RANK[(b.finding.severity ?? "Low") as keyof typeof RANK] <= floor);
}

export function fixPrompt(dir: string, o: FixPromptOptions = {}): { prompt: string; bugs: number; ids: string[] } {
  const bugs = fixableBugs(dir, o);
  let meta: { target?: string; project?: string; kind?: string } = {};
  try { meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")); } catch { /* an older run folder */ }
  if (!bugs.length) return { prompt: "", bugs: 0, ids: [] };
  // The code map, when the project has one: it turns a page address into the files that serve it.
  const serving = new Map<string, string>();
  if (meta.kind !== "security" && o.codeMap !== false) {
    const { map } = openCodeMap(o.codeDir ?? dir);
    if (map) {
      try {
        const base = o.codeDir ?? map.root;
        const rel = (p: string) => relative(base, resolve(map.root, p)).replace(/\\/g, "/");
        for (const b of bugs) { const line = servingLine(map, b.finding.page, rel); if (line) serving.set(b.finding.id, line); }
      } catch { /* a map that cannot be read leaves the prompt as it was */ }
      finally { map.close(); }
    }
  }
  const prompt = [
    `A QA run found ${bugs.length} bug${bugs.length === 1 ? "" : "s"} in this project${meta.project ? ` (${meta.project})` : ""}. Please fix ${bugs.length === 1 ? "it" : "them"}.`,
    "",
    meta.kind === "security"
      ? `The run read the project folder ${meta.target ?? ""}. Each "Page" below is a file in that folder, with a line number where there is one. When you are done, run \`tripwire security\` again to check.`
      : serving.size
        ? `The run tested ${meta.target ?? "the site"}. Addresses below are paths on that site. Where this project's CodeGraph map knew which code serves a page, it is listed under the bug: start there, but check it, since the map can be out of date.`
        : `The run tested ${meta.target ?? "the site"}. Addresses below are paths on that site: find the matching source files in this codebase.`,
    "",
    "How to work:",
    "- Take the bugs in the order given (most serious first).",
    "- For each one, find the real cause before changing anything. \"Where to look\" is a hint from the tester, who could not see the code. Trust the steps, the expected and the actual; check the hint.",
    "- Make the smallest change that fixes it. Do not refactor or restyle anything else.",
    "- If the same mistake appears in other places, fix those too and say where.",
    "- If a fix needs something only the owner can supply (a missing image, real copy, a decision), do not invent it. List it at the end.",
    "- If you believe a report is wrong, say why with what you found, and leave the code alone.",
    "",
    "When you are done, give me a short list: bug id, what you changed (file and line), and how I can retest it.",
    "",
    "## The bugs",
    "",
    bugs.map((b) => bugBlock(b, dir, serving.get(b.finding.id))).join("\n\n"),
    "",
  ].join("\n");
  return { prompt, bugs: bugs.length, ids: bugs.map((b) => b.finding.id) };
}
