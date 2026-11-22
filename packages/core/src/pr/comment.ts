// The pull request comment and the check-run text, rendered from a finished PR run folder.
// One comment per PR, found again by its hidden marker and updated in place.
// Screenshots are not embedded: a workflow token cannot host images, so the comment links
// to the workflow artifact (or the run folder) where the full report, screenshots and videos are.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boardState } from "../board.ts";
import { guideFor, readFixGuides, bugOrder, type BoardFinding } from "../bugfile.ts";
import { prVerdict, readChange, type PrInfo, type PrVerdict } from "./change.ts";

export const COMMENT_MARKER = "<!-- tripwire-qa -->";
const ICON: Record<string, string> = { PASS: "✅", WARN: "⚠️", FAIL: "❌", INCOMPLETE: "⏸️" };
const LINE: Record<string, string> = {
  PASS: "No new bugs. Merge away.",
  WARN: "Only small new bugs. Fine to merge, nicer to fix.",
  FAIL: "This change breaks something that matters. Fix before merging.",
  INCOMPLETE: "The run did not finish, so Tripwire cannot vouch for this change yet.",
};

/** Text from the app under test never pings anyone or breaks the table. */
export const safeCell = (s: string | undefined, max = 140) => {
  // GitHub never pings inside a code span, so the zero-width break only goes outside them (copied CSS stays clean).
  const t = (s ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|").replace(/</g, "&lt;")
    .split("`").map((part, i) => (i % 2 ? part : part.replace(/@(?=\w)/g, "@\u200b"))).join("`");
  if (t.length <= max) return t;
  // Never end on half an escape, and close a code span the cut left open.
  const cut = t.slice(0, max - 1).replace(/\\+$/, "").replace(/&[a-z]*$/, "");
  return (cut.split("`").length - 1) % 2 ? `${cut}…\`` : `${cut}…`;
};

export interface PrResult {
  verdict: PrVerdict; reason: string; notes: string[];
  fresh: BoardFinding[]; onBase: BoardFinding[]; needsReview: BoardFinding[];
  pr?: PrInfo; runId: string;
}

/** The verdict and bug lists, from the board (rules in prVerdict) and run.json. */
export function prResult(dir: string): PrResult {
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const board = boardState(dir);
  const finished = run.status === "finished" && run.verdict !== "INCOMPLETE";
  const v = prVerdict(board, { finished });
  const verdict = (["PASS", "WARN", "FAIL", "INCOMPLETE"].includes(run.verdict) ? run.verdict : v.verdict) as PrVerdict;
  return {
    verdict, reason: v.reason, notes: v.notes,
    fresh: [...v.fresh].sort(bugOrder), onBase: [...v.onBase].sort(bugOrder),
    needsReview: board.filter((e) => e.type === "needs_review" && !e.duplicateOf),
    pr: run.pr, runId: run.id,
  };
}

interface Ran { id: string; type: string; status: string }
function whatRan(dir: string): Ran[] {
  const a = join(dir, "agents");
  if (!existsSync(a)) return [];
  return readdirSync(a).filter((f) => f.endsWith(".json")).map((f) => { try { const j = JSON.parse(readFileSync(join(a, f), "utf8")); return { id: j.id ?? f.slice(0, -5), type: j.type ?? "", status: j.result?.output?.status ?? j.status ?? "" }; } catch { return null; } })
    .filter((x): x is Ran => !!x).sort((x, y) => x.id.localeCompare(y.id, undefined, { numeric: true }));
}

export interface CommentLinks {
  /** Where the full report lives: the workflow run page (its artifact), or a hosted report. */
  reportUrl?: string;
  artifactName?: string;
}

function bugTable(bugs: BoardFinding[], dir: string, limit = 20) {
  const store = readFixGuides(dir);
  const rows = bugs.slice(0, limit).map((f) => {
    const g = guideFor(f, store).guide;
    return `| ${f.id} | ${f.severity ?? ""} | ${safeCell(f.title)} | ${safeCell(f.page, 60)} | ${safeCell(g.whereToLook, 90)} (${g.confidence}) |`;
  });
  return ["| ID | Severity | Bug | Page | Where to look |", "|---|---|---|---|---|", ...rows, ...(bugs.length > limit ? [`| | | …and ${bugs.length - limit} more in the report | | |`] : [])].join("\n");
}

export function renderPrComment(dir: string, links: CommentLinks = {}): string {
  const r = prResult(dir);
  const change = readChange(dir);
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const base = r.pr?.base ?? "the base branch";
  const counts = (["Critical", "High", "Medium", "Low"] as const).map((s) => [s, r.fresh.filter((b) => b.severity === s).length] as const).filter(([, n]) => n);
  const out: string[] = [
    COMMENT_MARKER,
    `### ${ICON[r.verdict] ?? ""} Tripwire QA: ${r.verdict}`,
    "",
    `**${LINE[r.verdict] ?? r.reason}** ${r.verdict === "PASS" || r.verdict === "INCOMPLETE" ? "" : r.reason}`.trim(),
  ];
  if (r.fresh.length) {
    out.push("", `#### New in this change (${counts.map(([s, n]) => `${n} ${s}`).join(", ")})`, "", bugTable(r.fresh, dir));
  }
  if (r.onBase.length) {
    out.push("", `#### Already on \`${safeCell(base, 60)}\` (listed, not counted)`, "", `The Reviewer reproduced ${r.onBase.length === 1 ? "this one" : "these"} on the base build, so this change did not cause ${r.onBase.length === 1 ? "it" : "them"}.`, "", bugTable(r.onBase, dir, 10));
  }
  if (r.needsReview.length) out.push("", `${r.needsReview.length} more ${r.needsReview.length === 1 ? "finding needs" : "findings need"} a person to look (not counted): ${r.needsReview.slice(0, 8).map((f) => f.id).join(", ")}.`);
  const extra = r.notes.filter((n) => !/already on the base branch/.test(n));
  if (extra.length) out.push("", ...extra.map((n) => `> ${safeCell(n, 400)}`));

  // What changed and what ran
  const details: string[] = [];
  if (change) {
    const s = change.summary;
    details.push(`**Changed:** ${s.files.length} file${s.files.length === 1 ? "" : "s"} (+${s.additions} / -${s.deletions}): ${s.files.slice(0, 12).map((f) => `\`${safeCell(f.path, 80)}\``).join(", ")}${s.files.length > 12 ? ` and ${s.files.length - 12} more` : ""}.`);
    if (change.plan) {
      details.push(`**Risk:** ${change.plan.risk}. ${safeCell(change.plan.riskReason, 400)}`);
      details.push(`**Planned by** ${change.plan.source === "code" ? "Tripwire's rules (no model needed)" : change.plan.source === "change-impact" ? "the Change Impact agent" : "the fallback rule (every critical flow)"}: ${change.plan.agents.map((a) => a.type).join(", ")}, plus the Reviewer, who checks every bug on the base branch.`);
    }
  }
  const ran = whatRan(dir).filter((a) => a.type !== "lead");
  if (ran.length) details.push(`**Ran:** ${ran.map((a) => `${a.id} (${a.status || "done"})`).join(", ")}.`);
  if (r.pr?.headUrl) details.push(`**Tested build:** ${r.pr.headUrl}${r.pr.baseUrl ? `, compared with ${base} at ${r.pr.baseUrl}` : ""}.`);
  if (details.length) out.push("", "<details><summary>What changed and what ran</summary>", "", ...details.map((d) => `- ${d}`), "", "</details>");

  const cost = run.mode === "app" && typeof run.cost?.totalUsd === "number" ? ` · $${run.cost.totalUsd.toFixed(2)}` : "";
  out.push("",
    links.reportUrl
      ? `📎 Full report, bug files, screenshots and videos: [${links.artifactName ? `artifact \`${links.artifactName}\`` : "report"}](${links.reportUrl})`
      : `📎 Full report, bug files, screenshots and videos: \`tripwire-runs/${r.runId}/\` on the machine that ran it.`,
    "",
    `<sub>Tripwire QA counts only bugs this change introduced. A bug that also happens on \`${safeCell(base, 60)}\` is listed but never fails the check. Run ${r.runId}${cost}.</sub>`);
  return out.join("\n").slice(0, 60_000);
}

/** Title, summary and text for a GitHub check run. PASS and WARN pass; FAIL and INCOMPLETE fail. */
export function checkRunOutput(dir: string, links: CommentLinks = {}) {
  const r = prResult(dir);
  const title = r.verdict === "FAIL" ? `FAIL: ${r.reason}` : r.verdict === "WARN" ? `WARN: ${r.reason}` : r.verdict === "PASS" ? "PASS: no new bugs" : "INCOMPLETE: the run did not finish";
  const summary = [
    LINE[r.verdict] ?? "",
    r.onBase.length ? `${r.onBase.length} bug(s) already on ${r.pr?.base ?? "the base branch"} are listed but not counted.` : "",
    links.reportUrl ? `Full report: ${links.reportUrl}` : "",
  ].filter(Boolean).join("\n\n");
  const text = [
    r.fresh.length ? `## New in this change\n\n${bugTable(r.fresh, dir, 50)}` : "",
    r.onBase.length ? `## Already on ${r.pr?.base ?? "base"}\n\n${bugTable(r.onBase, dir, 50)}` : "",
  ].filter(Boolean).join("\n\n");
  return { conclusion: r.verdict === "PASS" || r.verdict === "WARN" ? "success" as const : "failure" as const, title: title.slice(0, 250), summary: summary.slice(0, 60_000), text: text.slice(0, 60_000), verdict: r.verdict };
}
