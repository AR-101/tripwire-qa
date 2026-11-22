// Saved regression cases, shared by both modes: one JSON file per case in
// tripwire-runs/cases/<name>.json (the layout the playbooks document).
// Claude Code mode writes them with the Write tool, App mode with test.saveCase,
// and the dashboard's Regression Library lists and re-runs them.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runsDir } from "./board.ts";

export interface CaseFields {
  name: string;
  steps: string[];
  /** "passed" / "failed" from App mode, or a short note from Claude Code mode. */
  lastResult?: string;
  lastRunAt?: string;
  lastRunId?: string;
  project?: string;
  journey?: string;
  environment?: string;
  tags?: string[];
  savedBy?: string;
}
/** A case as stored, plus its file name (without .json) as a stable id. Claude Code mode may add its own fields. */
export type SavedCase = CaseFields & { id: string } & Record<string, unknown>;

export const casesDir = (root: string) => join(runsDir(root), "cases");

/** Lower-case letters, digits and dashes only, so a case name can never leave the cases folder. */
export const caseSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "case";

/** Every saved case; a case without a project belongs to every project. */
export function listCases(root: string, project?: string): SavedCase[] {
  const dir = casesDir(root);
  if (!existsSync(dir)) return [];
  const out: SavedCase[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    try {
      const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
      const steps = Array.isArray(raw.steps) ? raw.steps.map(String) : [];
      out.push({ ...raw, id: f.slice(0, -5), name: String(raw.name ?? f.slice(0, -5)), steps } as SavedCase);
    } catch { /* a half-written or hand-edited file is skipped, not fatal */ }
  }
  return project ? out.filter((c) => !c.project || c.project === project) : out;
}

/** Creates or replaces a case (matched by name). */
export function saveCase(root: string, c: CaseFields): SavedCase {
  const dir = casesDir(root);
  mkdirSync(dir, { recursive: true });
  const id = caseSlug(c.name);
  const file = join(dir, `${id}.json`);
  const prev = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  const entry = { ...prev, ...c };
  writeFileSync(file, JSON.stringify(entry, null, 2));
  return { ...entry, id } as SavedCase;
}

/** Records the outcome of a re-run on an existing case. */
export function recordCaseResult(root: string, id: string, result: { lastResult: string; lastRunId?: string }) {
  const file = join(casesDir(root), `${caseSlug(id)}.json`);
  if (!existsSync(file)) throw new Error(`no saved case ${id}`);
  const prev = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...prev, ...result, lastRunAt: new Date().toISOString() }, null, 2));
}
