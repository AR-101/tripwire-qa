// One bug as a ticket: the same facts as bugs/F-xxx.md (both come from collectBugs), shaped for a
// tracker. Rendered as Atlassian Document Format for Jira, and as Markdown for MCP trackers.
// Every ticket carries "Tripwire ID: tw-<hash>", the finding hash, which is how a second push
// finds it again instead of filing a duplicate.
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { clipLine, type BugContext, type FixGuide } from "../bugfile.ts";

export interface TicketFile { path: string; name: string; kind: string; bytes: number; type: string }
export interface TicketDoc {
  findingId: string;
  hash: string;
  /** tw-<hash>, written into every ticket body. */
  marker: string;
  title: string;
  severity?: string;
  priority?: string;
  page?: string;
  facts: [string, string][];
  steps: string[];
  expected: string;
  actual: string;
  evidence: string[];
  reviewNote?: string;
  likelyCause?: string;
  guide: FixGuide;
  runId: string;
  onBase?: string;
  files: TicketFile[];
  skippedFiles: { path: string; reason: string }[];
}

const SAFE = /^evidence\/(?!.*\.\.)[\w@.\-/]+\.[a-z0-9]+$/i;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", webm: "video/webm", mp4: "video/mp4", json: "application/json", txt: "text/plain", log: "text/plain", html: "text/html", zip: "application/zip", har: "application/json" };
const one = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
export const ticketMarker = (hash: string) => `tw-${hash}`;

export interface FileOptions { traces?: boolean; maxBytes?: number }

/**
 * Files worth attaching: the bug's screenshots and text evidence, its clip (not the full session
 * video), and traces only when asked (they record test-account logins). Only files inside the run's
 * evidence folder, and none bigger than maxBytes.
 */
export function ticketFiles(b: BugContext, dir: string, o: FileOptions = {}) {
  const max = o.maxBytes ?? 10 * 1024 * 1024;
  const files: TicketFile[] = [];
  const skipped: { path: string; reason: string }[] = [];
  const seen = new Set<string>();
  const add = (path: string, kind: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (!SAFE.test(path)) { skipped.push({ path, reason: "not inside the run's evidence folder" }); return; }
    const full = join(dir, path);
    if (!existsSync(full)) { skipped.push({ path, reason: "file is missing" }); return; }
    const bytes = statSync(full).size;
    if (bytes > max) { skipped.push({ path, reason: `${(bytes / 1e6).toFixed(1)} MB is over the ${(max / 1e6).toFixed(0)} MB limit` }); return; }
    const ext = path.split(".").pop()!.toLowerCase();
    let name = basename(path);
    if (files.some((f) => f.name === name)) name = `${files.length + 1}-${name}`;
    files.push({ path, name, kind, bytes, type: MIME[ext] ?? "application/octet-stream" });
  };
  const f = b.finding;
  for (const e of f.evidence ?? []) {
    if (e.kind === "video") continue; // the clip below is the useful part; session videos are long
    if (e.kind === "trace") { if (o.traces) add(e.path, "trace"); continue; }
    add(e.path, e.kind);
  }
  if (b.clip) add(b.clip.file, "clip");
  if (o.traces) for (const t of b.traces) add(t.path, "trace");
  return { files, skipped };
}

export function ticketDoc(b: BugContext, dir: string, runId: string, o: FileOptions = {}): TicketDoc {
  const f = b.finding;
  const facts: [string, string][] = [
    ["Severity", f.severity ?? "Not set"], ["Priority", f.priority ?? "Not set"],
    ["Found by", b.foundBy], ["Reviewed by", b.reviewedBy ?? "not reviewed yet"], ["Reproduced", b.reproduced],
  ];
  if (b.environment) facts.push(["Environment", b.environment]);
  if (f.page) facts.push(["Page", one(f.page)]);
  if (f.element) facts.push(["Element", one(f.element)]);
  if (f.onBase) facts.push(["On the base branch", f.onBase === "reproduces" ? "reproduces (it was there before the change)" : f.onBase === "does not reproduce" ? "does not reproduce (the change caused it)" : "not checked"]);
  facts.push(["Run", `${runId}, finding ${f.id}`]);
  const evidence: string[] = [];
  if (b.clip) evidence.push(`video clip: ${clipLine(b.clip)}`);
  for (const e of f.evidence ?? []) evidence.push(`${e.kind}: ${one(e.path)}${one(e.caption) ? ` (${one(e.caption)})` : ""}`);
  for (const t of b.traces) evidence.push(`trace: ${t.path} (open with \`npx playwright show-trace ${t.path}\`)`);
  const { files, skipped } = ticketFiles(b, dir, o);
  return {
    findingId: f.id, hash: f.hash, marker: ticketMarker(f.hash),
    title: one(f.title), severity: f.severity, priority: f.priority, page: f.page,
    facts,
    steps: (f.stepsToReproduce ?? []).map((s) => one(s).replace(/^\d+[.)]\s*/, "")).filter(Boolean),
    expected: one(f.expected) || "Not recorded.", actual: one(f.actual) || "Not recorded.",
    evidence, reviewNote: f.reviewNote?.trim() || undefined, likelyCause: b.likelyCause, guide: b.guide,
    runId, onBase: f.onBase, files, skippedFiles: skipped,
  };
}

// ---------- Markdown (MCP trackers, previews) ----------

export function ticketMarkdown(d: TicketDoc): string {
  const out: string[] = [];
  out.push(d.facts.map(([k, v]) => `**${k}:** ${v}`).join("  \n"), "");
  out.push("### Steps to reproduce", ...(d.steps.length ? d.steps.map((s, i) => `${i + 1}. ${s}`) : ["Not recorded."]), "");
  out.push("### Expected result", d.expected, "", "### Actual result", d.actual, "");
  if (d.evidence.length) out.push("### Evidence", ...d.evidence.map((e) => `- ${e}`), `- run folder: \`tripwire-runs/${d.runId}/\``, "");
  if (d.reviewNote) out.push("### Review note", ...d.reviewNote.split("\n").map((l) => `> ${l}`.trimEnd()), "");
  if (d.likelyCause) out.push("### Likely cause", d.likelyCause, "");
  const g = d.guide;
  out.push("### Fix guide", `**Where to look:** ${g.whereToLook} (confidence: ${g.confidence})`);
  if (g.why) out.push(`**Why:** ${g.why}`);
  if (g.suggestedChange) out.push(`**Suggested change:** ${g.suggestedChange}`);
  if (g.retest) out.push(`**Retest:** ${g.retest}`);
  out.push("", "---", `Filed by Tripwire QA. Tripwire ID: ${d.marker}`);
  return out.join("\n");
}

// ---------- Atlassian Document Format (Jira Cloud) ----------

type Mark = { type: string; attrs?: Record<string, unknown> };
type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };
type Block = Record<string, unknown>;

/** Text with `code spans` and http(s) links turned into ADF marks. Never an empty text node. */
export function adfInline(s: string, marks: Mark[] = []): Inline[] {
  const out: Inline[] = [];
  const push = (text: string, m: Mark[]) => { if (text) out.push(m.length ? { type: "text", text, marks: m } : { type: "text", text }); };
  const re = /`([^`]+)`|(https?:\/\/[^\s)<>"]+)/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    push(s.slice(last, m.index), marks);
    if (m[1]) push(m[1], [...marks, { type: "code" }]);
    else { const url = m[2].replace(/[.,;:]+$/, ""); push(url, [...marks, { type: "link", attrs: { href: url } }]); push(m[2].slice(url.length), marks); }
    last = (m.index ?? 0) + m[0].length;
  }
  push(s.slice(last), marks);
  return out.length ? out : [{ type: "text", text: " " }];
}

const para = (content: Inline[]): Block => ({ type: "paragraph", content });
const heading = (text: string): Block => ({ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text }] });
const list = (kind: "orderedList" | "bulletList", items: string[]): Block => ({ type: kind, ...(kind === "orderedList" ? { attrs: { order: 1 } } : {}), content: items.map((i) => ({ type: "listItem", content: [para(adfInline(i))] })) });
const labelled = (label: string, value: string): Inline[] => [{ type: "text", text: `${label}: `, marks: [{ type: "strong" }] }, ...adfInline(value)];

export function ticketAdf(d: TicketDoc): Block {
  const content: Block[] = [];
  const facts: Inline[] = [];
  d.facts.forEach(([k, v], i) => { if (i) facts.push({ type: "hardBreak" }); facts.push(...labelled(k, v)); });
  content.push(para(facts));
  content.push(heading("Steps to reproduce"), d.steps.length ? list("orderedList", d.steps) : para(adfInline("Not recorded.")));
  content.push(heading("Expected result"), para(adfInline(d.expected)));
  content.push(heading("Actual result"), para(adfInline(d.actual)));
  if (d.evidence.length) {
    content.push(heading("Evidence"), list("bulletList", [...d.evidence, `run folder: \`tripwire-runs/${d.runId}/\``]));
    if (d.files.length) content.push(para(adfInline(`Attached: ${d.files.map((f) => f.name).join(", ")}.`)));
  }
  if (d.reviewNote) content.push(heading("Review note"), { type: "blockquote", content: d.reviewNote.split(/\n+/).filter((l) => l.trim()).map((l) => para(adfInline(l.trim()))) });
  if (d.likelyCause) content.push(heading("Likely cause"), para(adfInline(d.likelyCause)));
  const g = d.guide;
  content.push(heading("Fix guide"), para(labelled("Where to look", `${g.whereToLook} (confidence: ${g.confidence})`)));
  if (g.why) content.push(para(labelled("Why", g.why)));
  if (g.suggestedChange) content.push(para(labelled("Suggested change", g.suggestedChange)));
  if (g.retest) content.push(para(labelled("Retest", g.retest)));
  content.push({ type: "rule" }, para([{ type: "text", text: `Filed by Tripwire QA. Tripwire ID: ${d.marker}`, marks: [{ type: "em" }] }]));
  return { type: "doc", version: 1, content };
}
