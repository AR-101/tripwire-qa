// Run folders and the findings board for Claude Code mode.
// Layout: tripwire-runs/<id>/{run.json, plan.md, app-map.md, coverage.md, board.jsonl, bugs/, evidence/, report.md, report.html}
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { isAuthority, mergeBoard } from "./board-merge.ts";

export { isAuthority, mergeBoard } from "./board-merge.ts";

export const runsDir = (root: string) => join(root, "tripwire-runs");
export const mcpOutDir = (root: string) => join(runsDir(root), ".mcp-output");

export function newRun(root: string, meta: Record<string, unknown>): string {
  const id = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = join(runsDir(root), id);
  for (const d of ["bugs", "evidence"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id, startedAt: new Date().toISOString(), status: "running", ...meta }, null, 2));
  writeFileSync(join(dir, "board.jsonl"), "");
  writeFileSync(join(runsDir(root), "CURRENT"), id);
  return dir;
}

export function currentRun(root: string): string {
  const pointer = join(runsDir(root), "CURRENT");
  if (!existsSync(pointer)) throw new Error("No active run. Start one with `tripwire run new`.");
  const dir = join(runsDir(root), readFileSync(pointer, "utf8").trim());
  if (!existsSync(dir)) throw new Error(`Active run folder is missing: ${dir}`);
  return dir;
}

const Evidence = z.object({
  kind: z.enum(["screenshot", "video", "trace", "console", "network", "http", "scan"]),
  path: z.string().min(1),
  caption: z.string().optional(),
});

export const Finding = z.object({
  id: z.string().optional(),
  agent: z.string().min(1),
  type: z.enum(["bug", "observation", "needs_review"]),
  title: z.string().min(5).max(140),
  page: z.string().optional(),
  element: z.string().optional(),
  severity: z.enum(["Critical", "High", "Medium", "Low"]).optional(),
  priority: z.enum(["P1", "P2", "P3", "P4"]).optional(),
  stepsToReproduce: z.array(z.string()).optional(),
  expected: z.string().optional(),
  actual: z.string().optional(),
  environment: z.string().optional(),
  reproduced: z.enum(["yes", "no", "intermittent"]).optional(),
  evidence: z.array(Evidence).default([]),
  fixHint: z.string().optional(),
  updates: z.string().optional(), // id of an earlier entry this one updates
  duplicateOf: z.string().optional(), // Lead merges: "this finding is a duplicate of F-00X"
  reviewedBy: z.string().optional(),
  reviewNote: z.string().optional(),
  // PR runs: did the Reviewer reproduce this on the base build? Only the Lead or Reviewer can set it.
  onBase: z.enum(["reproduces", "does not reproduce", "not checked"]).optional(),
});
export type FindingT = z.infer<typeof Finding>;

/** Dedupe key: page + element + title words, so two agents filing the same thing collide. */
export function findingHash(f: FindingT): string {
  const norm = (s = "") => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return createHash("sha1").update([norm(f.page), norm(f.element), norm(f.title)].join("|")).digest("hex").slice(0, 10);
}

export function readBoard(dir: string): (FindingT & { id: string; at: string; hash: string })[] {
  const file = join(dir, "board.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}


export function postFinding(dir: string, raw: unknown) {
  // An update only needs the id and what changes; title, type and location come from the earlier entry.
  const r = (raw ?? {}) as Record<string, unknown>;
  let prev: ReturnType<typeof boardState>[number] | undefined;
  if (typeof r.updates === "string") {
    prev = boardState(dir).find((e) => e.id === r.updates);
    if (!prev) throw new Error(/^F-\d{3,}$/.test(r.updates)
      ? `No finding ${r.updates} to update.`
      : `"updates" takes only the id of the finding to update, for example "F-004" (got "${r.updates}"). Put any explanation in the other fields.`);
    raw = { title: prev.title, type: prev.type, page: prev.page, element: prev.element, ...r };
  }
  const parsed = Finding.parse(raw);
  // Evidence gate and required fields are checked on the merged state, so an update can add one piece at a time.
  const merged = prev ? { ...prev, ...Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined)), evidence: [...(prev.evidence ?? []), ...parsed.evidence] } : parsed;
  let gated = false;
  if (parsed.type === "bug" && merged.evidence.length === 0) { parsed.type = "needs_review"; gated = true; }
  if (parsed.type === "bug") {
    const missing = (["severity", "priority", "stepsToReproduce", "expected", "actual"] as const).filter((k) => !merged[k]);
    if (missing.length) throw new Error(`A bug needs: ${missing.join(", ")}. Post it as an observation until you have them.`);
  }
  for (const e of parsed.evidence) {
    if (!existsSync(join(dir, e.path)) && !existsSync(e.path)) {
      throw new Error(`Evidence file not found: ${e.path}. Run \`tripwire collect\` first, then use the path it prints.`);
    }
  }
  const board = readBoard(dir);
  const hash = findingHash(parsed);
  const dup = board.find((b) => b.hash === hash && b.id !== parsed.updates && !b.updates);
  const id = parsed.updates ?? `F-${String(board.filter((b) => !b.updates).length + 1).padStart(3, "0")}`;
  const entry = { ...parsed, id, at: new Date().toISOString(), hash, duplicateOf: parsed.duplicateOf ?? (dup && !parsed.updates ? dup.id : undefined) };
  appendFileSync(join(dir, "board.jsonl"), JSON.stringify(entry) + "\n");
  return { entry, gated, duplicateOf: entry.duplicateOf };
}

/** Latest state of each finding (merge rules in board-merge.ts, shared with the dashboard). */
export function boardState(dir: string) {
  return mergeBoard(readBoard(dir));
}

/** Moves files the Playwright MCP server saved into the active run's evidence folder. */
export function collect(root: string, dir: string): string[] {
  const src = mcpOutDir(root);
  if (!existsSync(src)) return [];
  const moved: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!/\.(png|jpe?g|webm|zip|json|txt|log|md)$/i.test(name)) continue;
      let target = join(dir, "evidence", basename(name));
      if (existsSync(target)) target = target.replace(/(\.[a-z0-9]+)$/i, `-${Date.now()}$1`);
      renameSync(p, target);
      moved.push(join("evidence", basename(target)));
    }
  };
  walk(src);
  return moved;
}
