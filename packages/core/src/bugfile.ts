// Bug report files: one Markdown file per confirmed bug, in the Bug Report Format
// (playbooks/bug-report-format.md). They are rendered from the findings board, so every fact
// (steps, expected, actual, evidence) is copied exactly as the agents recorded it, and each file
// gets the bug's video clip and a Fix Guide.
//
// Fix Guides come from, in order: one written into a bug file by hand or by a Claude Code agent
// (harvested before the file is re-rendered; the original is kept in bugs/originals/), the
// Reporter's structured guides (fix-guides.json), then the finder's own hint on the board.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { challengeState, challengeSummary, type ChallengePolicy } from "./challenge.ts";
import { witnessLine } from "./witness.ts";
import { agentCards } from "./arena/card-stats.ts";
import { readFixArena } from "./fix-arena.ts";
import { join } from "node:path";
import { boardState } from "./board.ts";
import { evidenceMoments, readClips, type Clip } from "./clips.ts";
import { linksFor } from "./tickets/ledger.ts";

export type BoardFinding = ReturnType<typeof boardState>[number];
export type Confidence = "low" | "medium" | "high";
export interface FixGuide { whereToLook: string; confidence: Confidence; why?: string; suggestedChange?: string; retest?: string }
export type GuideSource = "reporter" | "bug-file" | "agent" | "page";
export interface StoredGuide extends FixGuide { source: "reporter" | "bug-file"; likelyCause?: string }
export interface FixGuideStore { version: 1; guides: Record<string, StoredGuide>; aliases: Record<string, string> }
export type Feedback = Record<string, { verdict: "not_a_bug" | "confirmed"; reason?: string | null }>;

/** "Mark not a bug" lives in the dashboard; it mirrors it into the run folder so the CLI sees it too. */
export const FEEDBACK_FILE = "feedback.json";
export function readFeedback(dir: string): Feedback | undefined {
  try {
    const raw = JSON.parse(readFileSync(join(dir, FEEDBACK_FILE), "utf8"));
    const out: Feedback = {};
    for (const [id, v] of Object.entries(raw?.findings ?? {})) {
      const f = v as { verdict?: string; reason?: string | null };
      if (/^F-\d{3,}$/.test(id) && (f.verdict === "not_a_bug" || f.verdict === "confirmed")) out[id] = { verdict: f.verdict, reason: typeof f.reason === "string" ? f.reason : null };
    }
    return out;
  } catch { return undefined; }
}
export function writeFeedback(dir: string, fb: Feedback) {
  writeFileSync(join(dir, FEEDBACK_FILE), JSON.stringify({ version: 1, note: "Mirrored from the dashboard (Mark not a bug). The board itself is never edited.", findings: fb }, null, 2));
}

/** Last line of every file Tripwire renders. A bug file without it was written by someone else. */
export const FOOTER = "_Rendered by Tripwire QA from the findings board._";
const STORE = "fix-guides.json";
const BUG_FILE = /^F-\d{3,}\.md$/;
/** Paths a report may link to: inside the run's evidence folder, nothing that climbs out. */
export const SAFE_EVIDENCE = /^evidence\/(?!.*\.\.)[\w@.\-/]+\.[a-z0-9]+$/i;

// ---------- names ----------

const LABELS: Record<string, string> = {
  recon: "Recon", "change-impact": "Change Impact", functional: "Functional", "end-to-end": "End-to-End",
  exploratory: "Exploratory", "cross-browser": "Cross-Browser", payments: "Payments", forms: "Forms", api: "API",
  smoke: "Smoke", performance: "Performance", "security-hygiene": "Security Hygiene",
  "usability-accessibility": "Usability and Accessibility", regression: "Regression", reviewer: "Reviewer", report: "Report",
};

/** "end-to-end-1" -> "End-to-End Agent (end-to-end-1)", "lead" -> "Lead". */
export function agentName(id: string): string {
  if (id === "lead") return "Lead";
  const type = id.replace(/-\d+$/, "");
  const label = LABELS[type] ?? type.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  return `${label} Agent (${id})`;
}

/** Who filed it first. Lead and Reviewer updates take over `agent` on the board; `agents[0]` keeps the finder. */
export const finderOf = (f: BoardFinding) => f.agents?.[0] ?? f.agent;

// ---------- small text helpers ----------

/** One line: board text can carry newlines that would break a Markdown field. */
const line = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const secs = (s: number) => (s < 10 ? `${Math.round(s * 10) / 10} s` : `${Math.round(s)} s`);

/** Comma parts, each once: "staging, chromium, 1440x900, 1440x900" -> "Staging, chromium, 1440x900". */
export function cleanEnvironment(...envs: (string | undefined)[]): string {
  const parts = envs.flatMap((e) => line(e).split(/\s*,\s*/)).filter(Boolean);
  const keep: string[] = [];
  for (const p of parts) {
    const low = p.toLowerCase();
    if (keep.some((k) => k.toLowerCase() === low || k.toLowerCase().startsWith(low + " "))) continue;
    // A longer part ("staging http://...") replaces a shorter one it starts with ("staging").
    const shorter = keep.findIndex((k) => low.startsWith(k.toLowerCase() + " "));
    if (shorter >= 0) keep[shorter] = p; else keep.push(p);
  }
  const out = keep.join(", ");
  return out ? out[0].toUpperCase() + out.slice(1) : "";
}

/** "Yes (2/2)", "Intermittent (1/2)", "No", from the board's `reproduced` and any count in the review note. */
export function reproducedText(f: Pick<BoardFinding, "reproduced" | "reviewNote" | "environment">): string {
  const re = /reproduc\w*\D{0,40}?\b(\d{1,2})\s*(?:\/|of)\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:\/|of)\s*(\d{1,2})\s+(?:times|attempts|runs|tries)\b/i;
  let count = "";
  for (const text of [f.reviewNote, f.environment]) {
    const m = text ? re.exec(text) : null;
    if (!m) continue;
    const n = Number(m[1] ?? m[3]), d = Number(m[2] ?? m[4]);
    if (d > 0 && d <= 20 && n <= d) { count = ` (${n}/${d})`; break; }
  }
  if (f.reproduced === "yes") return `Yes${count}`;
  if (f.reproduced === "intermittent") return `Intermittent${count}`;
  if (f.reproduced === "no") return "No";
  return "Not stated";
}

// ---------- fix guides ----------

const LABEL_RE = /\*{0,2}\b(where to look|why|suggested change|retest|confidence)\b\*{0,2}\s*:\s*\*{0,2}/gi;

/**
 * Reads "Where to look: ... Why: ... Suggested change: ... Retest: ..." text (a bug file's Fix guide
 * section, or a finder's hint written in that shape). Returns null when there are no labels.
 */
export function parseGuideText(text: string): Partial<FixGuide> | null {
  const hits = [...text.matchAll(LABEL_RE)];
  if (!hits.length) return null;
  const out: Partial<FixGuide> = {};
  hits.forEach((m, i) => {
    const value = line(text.slice(m.index! + m[0].length, i + 1 < hits.length ? hits[i + 1].index : undefined))
      .replace(/^[*_\s]+|[*_\s]+$/g, "")
      // "X (confidence: high)" and "X, confidence: medium" leave a "(" or "," before the next label.
      .replace(/[\s(,;]+$/, "");
    const key = m[1].toLowerCase();
    if (key === "where to look") out.whereToLook = value.replace(/[.\s]+$/, "");
    else if (key === "why") out.why = value;
    else if (key === "suggested change") out.suggestedChange = value;
    else if (key === "retest") out.retest = value;
    else if (key === "confidence") { const c = /\b(low|medium|high)\b/i.exec(value); if (c) out.confidence = c[1].toLowerCase() as Confidence; }
  });
  // "(confidence: high)" or "Confidence: medium." written inside the where-to-look line.
  if (out.whereToLook) {
    const c = /[(.,;]?\s*\(?confidence\s*:?\s*(low|medium|high)\)?\.?/i.exec(out.whereToLook);
    if (c) { out.confidence ??= c[1].toLowerCase() as Confidence; out.whereToLook = line(out.whereToLook.replace(c[0], "")).replace(/[.,;]$/, ""); }
  }
  for (const k of Object.keys(out) as (keyof FixGuide)[]) if (!out[k]) delete out[k];
  return Object.keys(out).length ? out : null;
}

export function readFixGuides(dir: string): FixGuideStore {
  try {
    const s = JSON.parse(readFileSync(join(dir, STORE), "utf8")) as Partial<FixGuideStore>;
    return { version: 1, guides: s.guides ?? {}, aliases: s.aliases ?? {} };
  } catch { return { version: 1, guides: {}, aliases: {} }; }
}

const writeStore = (dir: string, s: FixGuideStore) => writeFileSync(join(dir, STORE), JSON.stringify(s, null, 2) + "\n");

/** Saves structured guides (the Reporter's output) for the bug files and the report. */
export function saveFixGuides(dir: string, items: ({ findingId: string; likelyCause?: string } & Partial<FixGuide>)[], source: StoredGuide["source"] = "reporter") {
  const store = readFixGuides(dir);
  for (const g of items) {
    if (!/^F-\d{3,}$/.test(g.findingId) || !line(g.whereToLook)) continue;
    const confidence = g.confidence && ["low", "medium", "high"].includes(g.confidence) ? g.confidence : "low";
    store.guides[g.findingId] = {
      whereToLook: line(g.whereToLook), confidence, source,
      ...(line(g.why) && { why: line(g.why) }), ...(line(g.suggestedChange) && { suggestedChange: line(g.suggestedChange) }),
      ...(line(g.retest) && { retest: line(g.retest) }), ...(line(g.likelyCause) && { likelyCause: line(g.likelyCause) }),
    };
  }
  writeStore(dir, store);
  return store;
}

/** The text of a "### <name>" section, up to the next heading. */
function section(md: string, name: RegExp): string | null {
  const lines = md.replace(/\r/g, "").split("\n");
  const at = lines.findIndex((l) => /^###\s/.test(l) && name.test(l.replace(/^###\s*/, "")));
  if (at < 0) return null;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) { if (/^#{1,3}\s/.test(l) || l.trim() === FOOTER) break; body.push(l); }
  return body.join("\n").trim() || null;
}

/**
 * Bug files someone else wrote (no Tripwire footer): keeps a copy in bugs/originals/, and saves
 * their Fix guide, Likely cause and BUG-xxx number so the re-rendered file and the report keep them.
 */
export function harvestBugFiles(dir: string): string[] {
  const bugs = join(dir, "bugs");
  if (!existsSync(bugs)) return [];
  const store = readFixGuides(dir);
  const harvested: string[] = [];
  for (const name of readdirSync(bugs).filter((n) => BUG_FILE.test(n))) {
    const text = readFileSync(join(bugs, name), "utf8");
    if (text.includes(FOOTER)) continue;
    const id = name.replace(/\.md$/, "");
    mkdirSync(join(bugs, "originals"), { recursive: true });
    if (!existsSync(join(bugs, "originals", name))) copyFileSync(join(bugs, name), join(bugs, "originals", name));
    const alias = /^##\s*\[(BUG-\d+)\]/m.exec(text)?.[1];
    if (alias) store.aliases[alias] = id;
    const guide = parseGuideText(section(text, /^fix guide/i) ?? "");
    const cause = section(text, /^likely cause/i);
    if (guide?.whereToLook) store.guides[id] = { ...guide, whereToLook: guide.whereToLook, confidence: guide.confidence ?? "low", source: "bug-file", ...(cause && { likelyCause: line(cause) }) };
    else if (cause && store.guides[id]) store.guides[id].likelyCause = line(cause);
    harvested.push(id);
  }
  if (harvested.length) writeStore(dir, store);
  return harvested;
}

/** The guide for one bug: a stored one, else the finder's hint, else one that only names the page. */
export function guideFor(f: BoardFinding, store: FixGuideStore): { guide: FixGuide; source: GuideSource; likelyCause?: string } {
  const retest = `Repeat the steps to reproduce. Expected: ${line(f.expected) || "the expected result above"}`;
  // "(confidence: x)" follows this line when rendered, so it never ends in its own full stop.
  const tidyWhere = (s: string) => line(s).replace(/[\s.,;(]+$/, "");
  const stored = store.guides[f.id];
  if (stored) {
    const { source, likelyCause, ...guide } = stored;
    return { guide: { ...guide, whereToLook: tidyWhere(guide.whereToLook), retest: guide.retest ?? retest }, source, likelyCause };
  }
  if (line(f.fixHint)) {
    const parsed = parseGuideText(f.fixHint!);
    const guide: FixGuide = parsed?.whereToLook ? { ...parsed, whereToLook: tidyWhere(parsed.whereToLook), confidence: parsed.confidence ?? "low" } : { whereToLook: tidyWhere(f.fixHint!), confidence: "low" };
    return { guide: { ...guide, retest: guide.retest ?? retest }, source: "agent" };
  }
  const where = [f.page && `the page ${line(f.page)}`, f.element && line(f.element)].filter(Boolean).join(", ");
  return { guide: { whereToLook: where || "the screen in the steps above", confidence: "low", retest }, source: "page" };
}

// ---------- evidence ----------

export interface TraceRef { path: string; agent: string; at: number }

/** Playwright traces in the run (evidence/<agent>-trace-<ms>.zip, written when a session closes). */
export function listTraces(dir: string): TraceRef[] {
  const ev = join(dir, "evidence");
  if (!existsSync(ev)) return [];
  return readdirSync(ev).map((f) => /^([a-z0-9][a-z0-9-]*)-trace-(\d+)\.zip$/i.exec(f)).filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ path: `evidence/${m[0]}`, agent: m[1], at: Number(m[2]) })).sort((a, b) => a.at - b.at);
}

export interface BugContext {
  finding: BoardFinding;
  status: "New" | "Confirmed" | "Not a bug";
  statusReason?: string;
  foundBy: string;
  reviewedBy?: string;
  reproduced: string;
  environment: string;
  duplicates: BoardFinding[];
  clip?: Clip;
  traces: TraceRef[];
  guide: FixGuide;
  guideSource: GuideSource;
  likelyCause?: string;
  /** Tickets filed for this bug (tripwire-runs/tickets.json), from any run of the project. */
  tickets: { system: string; key: string; url?: string }[];
  /** The Fix Guide arena this bug's guide won, when the run had one. */
  fixArena?: { approach: string; score: number; rivals: number; survived: string[]; reason: string };
  /** The challenge round this bug survived, when the run had one. */
  challenge?: { score: number; reason: string; judgedBy?: string; beaten: { level: string; title: string; answer?: string }[]; conceded: { level: string; title: string }[]; noAttacks?: string; witness?: string; witnessSecond?: number | null };
}

/** The run's challenge policy (run.json). Runs from before the challenge round have none, so it is off for them. */
export function challengePolicy(dir: string): ChallengePolicy {
  try { const p = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")).challenge; return p === "serious" || p === "all" ? p : "off"; } catch { return "off"; }
}

const SEVERITY = ["Critical", "High", "Medium", "Low"];
const PRIORITY = ["P1", "P2", "P3", "P4"];
export const bugOrder = (a: BoardFinding, b: BoardFinding) =>
  (SEVERITY.indexOf(a.severity ?? "Low") - SEVERITY.indexOf(b.severity ?? "Low")) || (PRIORITY.indexOf(a.priority ?? "P4") - PRIORITY.indexOf(b.priority ?? "P4")) || a.id.localeCompare(b.id, undefined, { numeric: true });

/**
 * Everything a bug file or a report card shows about each confirmed bug, most severe first.
 * One place, so the Markdown files, the HTML report and the handoff pack always agree.
 */
export function collectBugs(dir: string, opts: { feedback?: Feedback; clips?: Clip[] } = {}): BugContext[] {
  const board = boardState(dir);
  const store = readFixGuides(dir);
  const clips = new Map((opts.clips ?? readClips(dir)).map((c) => [c.findingId, c]));
  const traces = listTraces(dir);
  const steps = evidenceMoments(dir);
  const momentAt = (path: string) => steps.get(path)?.at ?? (existsSync(join(dir, path)) ? statSync(join(dir, path)).mtimeMs : undefined);
  const feedback = opts.feedback ?? readFeedback(dir);
  const links = linksFor(dir, board.map((f) => f.hash));
  // A bug that still owes its challenge is not confirmed, so it gets no bug file and no report card.
  const policy = challengePolicy(dir);
  const owed = new Set(challengeSummary(dir, policy).notChallenged);
  const rounds = challengeState(dir);
  const held = agentCards(dir);
  const arenas = readFixArena(dir);
  return board.filter((f) => f.type === "bug" && !f.duplicateOf && !owed.has(f.id)).sort(bugOrder).map((f) => {
    const round = rounds.get(f.id);
    const duplicates = board.filter((d) => d.duplicateOf === f.id);
    const fb = feedback?.[f.id];
    // The trace of each tester's session that holds this bug: the first one that closed after its evidence was saved.
    const agents = [...new Set([...(f.agents ?? [f.agent])].filter((a) => a !== "lead"))];
    const mine: TraceRef[] = [];
    for (const a of agents) {
      const times = (f.evidence ?? []).filter((e) => e.path.startsWith(`evidence/${a}-`) || steps.get(e.path)?.agent === a).map((e) => momentAt(e.path)).filter((t): t is number => t !== undefined);
      if (!times.length) continue;
      const first = Math.min(...times);
      const t = traces.find((x) => x.agent === a && x.at >= first - 2000);
      if (t) mine.push(t);
    }
    const { guide, source, likelyCause } = guideFor(f, store);
    return {
      finding: f,
      status: fb?.verdict === "not_a_bug" ? "Not a bug" : fb?.verdict === "confirmed" ? "Confirmed" : "New",
      statusReason: fb?.reason ?? undefined,
      foundBy: `${agentName(finderOf(f))}${held.get(finderOf(f)) ? ` (card: ${held.get(finderOf(f))!.label})` : ""}`,
      reviewedBy: f.reviewedBy ? agentName(f.reviewedBy) : undefined,
      reproduced: reproducedText(f),
      environment: cleanEnvironment(f.environment, ...duplicates.map((d) => d.environment)),
      duplicates,
      clip: clips.get(f.id),
      traces: mine,
      guide, guideSource: source, likelyCause,
      tickets: (links[f.hash] ?? []).map((l) => ({ system: l.system, key: l.key, url: l.url && /^https?:\/\//.test(l.url) ? l.url : undefined })),
      ...(() => { const a = arenas[f.id]; const w = a?.entries.find((e) => e.id === a.winner); return w ? { fixArena: { approach: w.card, score: w.total, rivals: a.entries.length - 1, survived: w.survived, reason: a.reason } } : {}; })(),
      ...(round?.outcome?.survived ? { challenge: {
        score: round.outcome.total, reason: round.outcome.reason, judgedBy: round.judgedBy ? agentName(round.judgedBy) : undefined, noAttacks: round.noAttacks,
        beaten: round.attacks.filter((a) => a.state === "rebutted").map((a) => ({ level: a.level, title: a.title, answer: a.answer })),
        conceded: round.attacks.filter((a) => a.state !== "rebutted").map((a) => ({ level: a.level, title: a.title })),
        ...(round.witness ? { witness: witnessLine(round.witness), witnessSecond: round.witness.result === "confirms" ? round.witness.second ?? null : null } : {}),
      } } : {}),
    } satisfies BugContext;
  });
}

// ---------- rendering ----------

/** "0:18 and 0:25" */
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function clipLine(c: Clip): string {
  const when = c.moments.length ? `; the evidence is on screen at ${list([...new Set(c.moments.map(clock))])} of the clip` : "";
  return `${c.file} (${secs(c.seconds)}, cut from ${c.agent}'s session video at ${clock(c.from)} to ${clock(c.to)}${when}${c.matched ? "" : "; times are estimated"})`;
}

/** One bug in the Bug Report Format. Pure: everything comes from the context. */
export function renderBugFile(b: BugContext): string {
  const f = b.finding;
  const out: string[] = [];
  out.push(`## [${f.id}] ${line(f.title)}`, "");
  out.push(`**Severity:** ${f.severity ?? "Not set"}   **Priority:** ${f.priority ?? "Not set"}   **Status:** ${b.status}`);
  if (b.tickets.length) out.push(`**Ticket:** ${b.tickets.map((t) => (t.url ? `[${line(t.key)}](${t.url})` : line(t.key))).join(", ")}`);
  out.push(`**Found by:** ${b.foundBy}${b.reviewedBy ? `   **Reviewed by:** ${b.reviewedBy}` : "   **Reviewed by:** not reviewed yet"}`);
  out.push(`**Reproduced:** ${b.reproduced}`);
  if (b.environment) out.push(`**Environment:** ${b.environment}`);
  const where = [f.page && `**Page:** ${line(f.page)}`, f.element && `**Element:** ${line(f.element)}`].filter(Boolean);
  if (where.length) out.push(where.join("   "));
  if (b.duplicates.length) out.push(`**Also filed as:** ${b.duplicates.map((d) => `${d.id} (${agentName(finderOf(d))})`).join(", ")}`);
  if (f.onBase) out.push(`**On the base branch:** ${f.onBase === "reproduces" ? "reproduces, so it was there before this change" : f.onBase === "does not reproduce" ? "does not reproduce, so this change caused it" : "not checked"}`);
  if (b.status === "Not a bug") out.push("", `> Marked not a bug by your team${b.statusReason ? `: ${line(b.statusReason)}` : "."}`);
  const steps = (f.stepsToReproduce ?? []).map((s) => line(s).replace(/^\d+[.)]\s*/, "")).filter(Boolean);
  out.push("", "### Steps to reproduce", ...(steps.length ? steps.map((s, i) => `${i + 1}. ${s}`) : ["Not recorded."]));
  out.push("", "### Expected result", line(f.expected) || "Not recorded.");
  out.push("", "### Actual result", line(f.actual) || "Not recorded.");
  out.push("", "### Evidence");
  if (b.clip) {
    out.push(`- video clip: ${clipLine(b.clip)}`);
    out.push(`- video: ${b.clip.source} (${b.clip.agent}'s full session)`);
  }
  for (const e of f.evidence ?? []) {
    if (b.clip && e.path === b.clip.source) continue;
    out.push(`- ${e.kind}: ${line(e.path)}${line(e.caption) ? ` (${line(e.caption)})` : ""}`);
  }
  for (const t of b.traces) out.push(`- trace: ${t.path} (${t.agent}'s browser session; open it with \`npx playwright show-trace ${t.path}\`)`);
  if (f.reviewNote?.trim()) out.push("", "### Review note", ...f.reviewNote.replace(/\r/g, "").split("\n").map((l) => `> ${l}`.trimEnd()));
  if (b.challenge) {
    const c = b.challenge;
    out.push("", "### Challenge round", `Survived, with ${c.score} of 100${c.judgedBy ? ` from ${c.judgedBy}` : ""}. A Skeptic attacked this bug before it was confirmed.`);
    if (c.beaten.length) out.push("", "Attacks it beat:", ...c.beaten.map((a) => `- ${a.level}: ${line(a.title)}${a.answer ? `. Answer: ${line(a.answer)}` : ""}`));
    if (c.conceded.length) out.push("", "Points it conceded (none of them fatal):", ...c.conceded.map((a) => `- ${a.level}: ${line(a.title)}`));
    if (!c.beaten.length && !c.conceded.length) out.push("", `The Skeptic found nothing to attack${c.noAttacks ? `: ${line(c.noAttacks)}` : "."}`);
    if (c.witness) out.push("", `Video witness: ${line(c.witness)}`);
  }
  if (b.likelyCause) out.push("", "### Likely cause", b.likelyCause);
  const g = b.guide;
  out.push("", "### Fix guide", `**Where to look:** ${g.whereToLook} (confidence: ${g.confidence})`);
  if (g.why) out.push(`**Why:** ${g.why}`);
  if (g.suggestedChange) out.push(`**Suggested change:** ${g.suggestedChange}`);
  if (g.retest) out.push(`**Retest:** ${g.retest}`);
  if (b.fixArena) out.push("", `_This guide won a Fix Guide arena against ${b.fixArena.rivals} other proposal${b.fixArena.rivals === 1 ? "" : "s"} (approach: ${b.fixArena.approach}, ${b.fixArena.score} of 100). ${line(b.fixArena.reason)}${b.fixArena.survived.length ? ` Attacks it survived: ${b.fixArena.survived.map((x) => line(x)).join("; ")}.` : ""}_`);
  if (b.guideSource === "agent") out.push("", "_From the finder's own hint on the board._");
  if (b.guideSource === "page") out.push("", "_No code or network evidence points at a file yet, so this guide only names the screen._");
  out.push("", "---", FOOTER, "");
  return out.join("\n");
}

/**
 * Writes bugs/F-xxx.md for every confirmed bug (harvesting hand-written files first) and removes
 * files Tripwire rendered earlier for findings that are no longer bugs. Returns the bugs it wrote.
 */
export function writeBugFiles(dir: string, opts: { feedback?: Feedback; clips?: Clip[] } = {}) {
  harvestBugFiles(dir);
  const bugs = collectBugs(dir, opts);
  const bugsDir = join(dir, "bugs");
  mkdirSync(bugsDir, { recursive: true });
  const ids = new Set(bugs.map((b) => b.finding.id));
  for (const b of bugs) {
    const file = join(bugsDir, `${b.finding.id}.md`);
    const text = renderBugFile(b);
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  }
  for (const name of readdirSync(bugsDir).filter((n) => BUG_FILE.test(n))) {
    if (ids.has(name.replace(/\.md$/, ""))) continue;
    if (readFileSync(join(bugsDir, name), "utf8").includes(FOOTER)) { try { unlinkSync(join(bugsDir, name)); } catch { /* in use */ } }
  }
  return bugs;
}
