// What a branch or PR changed, and which agents should test it.
// Plain cases are decided in code, with no model call:
//   - only stylesheets (and images or fonts) changed: Cross-Browser + Usability and Accessibility
//   - only docs, tests or lockfiles changed: Smoke
// Anything else goes to the Change Impact agent, whose recommendation code then completes with
// Smoke and with Regression when saved cases match a touched feature.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { SavedCase } from "../cases.ts";
import { changedFiles, commitTitle, mergeBase, resolveRef, type ChangedFile } from "./git.ts";
import { isEndpoint, routeLabel, type CodeMapReport } from "../codegraph.ts";

export type FileClass = "noise" | "docs" | "style" | "code";
export type Risk = "Critical" | "High" | "Medium" | "Low" | "None";

const LOCKFILE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|go\.sum|Pipfile\.lock|uv\.lock)$/i;
const GENERATED = /(^|\/)(dist|build|out|coverage|\.next|\.turbo|\.vercel|node_modules)\/|\.min\.(js|css)$|\.map$|(^|\/)__snapshots__\/|\.snap$/i;
const TESTS = /(^|\/)(__tests__|__mocks__|tests?|e2e|cypress|playwright)\/|\.(test|spec)\.[a-z0-9]+$/i;
const REPO_META = /(^|\/)(\.github|\.gitlab|\.circleci|\.husky|\.vscode|\.idea)\/|(^|\/)(\.gitignore|\.gitattributes|\.editorconfig|\.prettierrc[^/]*|\.eslintrc[^/]*|\.nvmrc|CODEOWNERS)$/i;
const DOCS = /\.(md|mdx|markdown|txt|rst|adoc)$|(^|\/)(docs?|documentation)\/|(^|\/)(LICENSE|LICENCE|NOTICE|AUTHORS|CHANGELOG)[^/]*$/i;
const STYLE = /\.(css|scss|sass|less|styl|stylus|pcss|postcss)$/i;
const ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot)$/i;

/** noise: lockfiles, generated files, tests, repo tooling. docs: prose. style: stylesheets, images, fonts. */
export function classifyFile(path: string): FileClass {
  const p = path.replaceAll("\\", "/");
  if (LOCKFILE.test(p) || GENERATED.test(p) || TESTS.test(p) || REPO_META.test(p)) return "noise";
  if (DOCS.test(p)) return "docs";
  if (STYLE.test(p) || ASSET.test(p)) return "style";
  return "code";
}

export interface ChangeSummary {
  base: string; head: string; baseSha: string; headSha: string; mergeBase: string; headTitle: string;
  files: (ChangedFile & { class: FileClass })[];
  counts: Record<FileClass, number>;
  additions: number; deletions: number;
  kind: "style-only" | "docs-only" | "code" | "empty";
  /** Pages and endpoints the change reaches, from the project's CodeGraph map, when it has one. */
  codeMap?: CodeMapReport;
}

export async function summarizeChange(repo: string, base: string, head: string): Promise<ChangeSummary> {
  const [baseSha, headSha] = await Promise.all([resolveRef(repo, base), resolveRef(repo, head)]);
  const [mb, files, headTitle] = await Promise.all([mergeBase(repo, baseSha, headSha), changedFiles(repo, baseSha, headSha), commitTitle(repo, headSha)]);
  return summarizeFiles({ base, head, baseSha, headSha, mergeBase: mb, headTitle }, files);
}

export function summarizeFiles(refs: Omit<ChangeSummary, "files" | "counts" | "additions" | "deletions" | "kind">, raw: ChangedFile[]): ChangeSummary {
  const files = raw.map((f) => ({ ...f, class: classifyFile(f.path) }));
  const counts: Record<FileClass, number> = { noise: 0, docs: 0, style: 0, code: 0 };
  for (const f of files) counts[f.class]++;
  const kind = !files.length ? "empty" : counts.code ? "code" : counts.style ? "style-only" : "docs-only";
  return { ...refs, files, counts, additions: files.reduce((s, f) => s + f.additions, 0), deletions: files.reduce((s, f) => s + f.deletions, 0), kind };
}

// ---------- the Change Impact agent's output (playbooks/change-impact.md) ----------

const RiskEnum = z.enum(["Critical", "High", "Medium", "Low", "None"]);
export const ChangeImpactOutput = z.object({
  changedAreas: z.array(z.object({
    file: z.string(), changeType: z.string().optional(), layer: z.string().optional(), linesChanged: z.number().optional(),
    summary: z.string().describe("one line: what behaviour changed"), features: z.array(z.string()).default([]),
    risk: RiskEnum, noise: z.boolean().default(false), needsReview: z.string().optional(),
  })).default([]),
  blastRadius: z.array(z.object({ feature: z.string(), reachedVia: z.array(z.string()).default([]), routes: z.array(z.string()).default([]), endpoints: z.array(z.string()).default([]) })).default([]),
  risk: RiskEnum,
  riskReason: z.string(),
  recommendedPlan: z.array(z.object({
    agent: z.string(), scope: z.array(z.string()).min(1),
    successCriteria: z.union([z.string(), z.array(z.string())]).describe("checkable statements"), why: z.string().default(""),
  })).min(1),
  regressionCases: z.array(z.string()).default([]),
  fixHints: z.record(z.string(), z.object({ features: z.array(z.string()).default([]), functions: z.array(z.string()).default([]), check: z.string().default("") })).default({}),
  unmapped: z.array(z.object({ file: z.string(), reason: z.string() })).default([]),
});
export type ChangeImpactT = z.infer<typeof ChangeImpactOutput>;

// ---------- the plan ----------

export interface PlannedAgent { type: string; scope: string[]; successCriteria: string[]; why: string }
export interface ChangePlan {
  kind: ChangeSummary["kind"];
  /** code: decided by rules; change-impact: from the agent; fallback: the agent did not finish. */
  source: "code" | "change-impact" | "fallback";
  risk: Risk;
  riskReason: string;
  agents: PlannedAgent[];
  /** Agent types the Lead may spawn in this run: the plan's, plus the Reviewer and a narrow Recon. */
  allowedTypes: string[];
  regressionCases: string[];
  fixHints: ChangeImpactT["fixHints"];
  notes: string[];
}

export interface PlanContext {
  /** The head build's URL (what the testers open). */
  url: string;
  criticalFlows: string[];
  cases: SavedCase[];
  /** Agent types that exist (built-in and custom), so a recommendation of an unknown type is dropped. */
  knownTypes: string[];
}

const ALWAYS_ALLOWED = ["reviewer", "recon"];
const withAllowed = (p: Omit<ChangePlan, "allowedTypes">): ChangePlan => ({ ...p, allowedTypes: [...new Set([...p.agents.map((a) => a.type), ...ALWAYS_ALLOWED])] });
const list = (xs: string[], n = 4) => (xs.length > n ? `${xs.slice(0, n).join(", ")} and ${xs.length - n} more` : xs.join(", "));

/** The pages a style change can touch: each critical flow, on the head build. */
function stylePages(ctx: PlanContext) {
  return ctx.criticalFlows.length ? ctx.criticalFlows.map((f) => `${f} (${ctx.url})`) : [`${ctx.url} and the pages its main navigation reaches`];
}

function smoke(ctx: PlanContext, why: string): PlannedAgent {
  const journey = ctx.criticalFlows[0] ?? "open the home page and the main journey";
  return { type: "smoke", scope: [`${journey} (${ctx.url})`], successCriteria: ["the app loads with no server error", `"${journey}" can be completed`, "no console errors on the main pages"], why };
}

/** Plans that need no model: style-only, docs or noise only, nothing changed. Null means "ask Change Impact". */
export function fixedPlan(s: ChangeSummary, ctx: PlanContext): ChangePlan | null {
  const names = s.files.filter((f) => f.class === "style").map((f) => f.path);
  if (s.kind === "style-only") {
    const pages = stylePages(ctx);
    return withAllowed({
      kind: s.kind, source: "code", risk: "Low",
      riskReason: `Only styles changed (${list(names)}), so the risk is how pages look and whether people can still use them. No logic changed.`,
      agents: [
        {
          type: "cross-browser", scope: pages, why: "Styling can break differently per engine and screen size.",
          successCriteria: [
            "each page in scope renders with no overlap, cut-off text or hidden controls at 1440x900, 768x1024 and 375x812 on every installed engine",
            "every button, link and field in the critical flows can be reached and used at each size (layout.check finds nothing a person cannot reach)",
          ],
        },
        {
          type: "usability-accessibility", scope: pages, why: "Colour, spacing and focus styles decide whether people can read and operate the page.",
          successCriteria: [
            "a11y.scan at 1440x900 and 375x812 on each page in scope, with every serious or critical violation listed",
            "text and button contrast meets WCAG 2.1 AA",
            "keyboard focus is visible on every link, button and field in the critical flows",
          ],
        },
      ],
      regressionCases: [], fixHints: Object.fromEntries(names.map((n) => [n, { features: ["page layout and look"], functions: [], check: "layout and contrast on every page that loads it" }])),
      notes: ["Planned in code: a styling-only change gets Cross-Browser and Usability and Accessibility, nothing else."],
    });
  }
  if (s.kind === "docs-only" || s.kind === "empty") {
    return withAllowed({
      kind: s.kind, source: "code", risk: "None",
      riskReason: s.kind === "empty" ? "Nothing changed between the two refs." : `Only docs, tests or tooling changed (${list(s.files.map((f) => f.path))}).`,
      agents: [smoke(ctx, "Nothing that runs in the app changed, so one quick journey proves the build still works.")],
      regressionCases: [], fixHints: {}, notes: ["Planned in code: no app code changed, so Smoke only."],
    });
  }
  return null;
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["page", "flow", "with", "from", "into", "user", "users", "test"].includes(w));

/** Saved cases that belong to a touched feature: a shared tag, a shared meaningful word, or named by Change Impact. */
export function matchCases(cases: SavedCase[], features: string[], named: string[] = []) {
  const fw = new Set(features.flatMap(words));
  const tags = new Set(features.map((f) => f.toLowerCase()));
  const want = new Set(named.map((n) => n.toLowerCase()));
  return cases.filter((c) => want.has(c.name.toLowerCase()) || want.has(c.id) || (c.tags ?? []).some((t) => tags.has(t.toLowerCase()) || fw.has(t.toLowerCase()))
    || words(`${c.name} ${c.journey ?? ""}`).some((w) => fw.has(w)));
}

/** The code map's pages as a line for the Change Impact agent: facts from the code, to check, not guesses. */
export function codeMapBrief(s: ChangeSummary) {
  const cm = s.codeMap;
  if (!cm) return "";
  if (!cm.routes.length) return `${cm.engine}'s map of the code found no page or endpoint that reaches the changed files${cm.notInMap.length ? ` (not in the map: ${list(cm.notInMap, 6)})` : ""}.`;
  return [`${cm.engine}'s map of the code traced the changed files to these pages and endpoints (page, the file that serves it, and the chain of callers). Use it as a starting point and check it with git.read; Tripwire adds any of these you leave out of the plan:`,
    ...cm.routes.slice(0, 30).map((r) => `- ${routeLabel(r)} served by ${r.file}:${r.line}${r.via.length ? `, reached through ${r.via.slice(0, 4).join(" <- ")}` : ", changed directly"}`),
    ...(cm.routes.length > 30 ? [`- and ${cm.routes.length - 30} more`] : []),
    ...cm.notes.map((n) => `Note: ${n}`)].join("\n");
}

/** Code map pages that no agent's scope names yet. */
export function unscopedPages(s: ChangeSummary, agents: PlannedAgent[], max = 12) {
  const text = agents.flatMap((a) => a.scope).join(" \n ").toLowerCase();
  const seen = new Set<string>();
  return (s.codeMap?.routes ?? []).filter((r) => {
    const key = routeLabel(r);
    if (seen.has(key)) return false;
    seen.add(key);
    return !text.includes(r.path.toLowerCase());
  }).slice(0, max);
}

/** Puts the pages the code map traced the change to into the plan, so none is left untested. Done in code. */
export function addCodeMapPages(s: ChangeSummary, byType: Map<string, PlannedAgent>, ctx: PlanContext, notes: string[]) {
  if (!s.codeMap?.routes.length) return;
  const missing = unscopedPages(s, [...byType.values()]);
  const total = new Set(s.codeMap.routes.map(routeLabel)).size;
  if (!missing.length) { notes.push(`${s.codeMap.engine} traced the change to ${total} page${total === 1 ? "" : "s"} or endpoint${total === 1 ? "" : "s"}, and every one is already in scope.`); return; }
  const why = (r: (typeof missing)[number]) => `${routeLabel(r)}${r.via.length ? ` (reached through ${r.via.slice(0, 3).join(", ")})` : ""}`;
  const pages = missing.filter((r) => !isEndpoint(r)), endpoints = missing.filter(isEndpoint);
  const put = (type: string, items: typeof missing, criteria: string[], reason: string) => {
    if (!items.length) return;
    const t = ctx.knownTypes.includes(type) ? type : "functional";
    const scope = items.map((r) => (isEndpoint(r) ? `${routeLabel(r)} on ${ctx.url}` : `${r.path} (${ctx.url.replace(/\/$/, "")}${r.path.replace(/\[\.{3}[^\]]+\]|\[[^\]]+\]|:[A-Za-z_]\w*|\{[^}]+\}|<[^>]+>/g, "1")})`));
    const prev = byType.get(t);
    if (prev) { prev.scope = [...new Set([...prev.scope, ...scope])]; prev.successCriteria = [...new Set([...prev.successCriteria, ...criteria])]; prev.why = [prev.why, reason].filter(Boolean).join(" "); }
    else byType.set(t, { type: t, scope, successCriteria: criteria, why: reason });
  };
  put("functional", pages, ["each page the code map traced the change to loads with no server error and its main actions work"], `The code map traced the change to ${pages.map(why).join("; ")}.`);
  put("api", endpoints, ["each endpoint the code map traced the change to answers with the expected status and body for a valid and an invalid request"], `The code map traced the change to ${endpoints.map(why).join("; ")}.`);
  notes.push(`${s.codeMap.engine} traced the change to ${total} page${total === 1 ? "" : "s"} or endpoint${total === 1 ? "" : "s"}; ${missing.length} that no agent had in scope ${missing.length === 1 ? "was" : "were"} added: ${list(missing.map(routeLabel), 6)}.`);
}

/** Completes Change Impact's recommendation: known types only, merged per type, plus Smoke and matching Regression. */
export function planFromImpact(s: ChangeSummary, impact: ChangeImpactT, ctx: PlanContext): ChangePlan {
  const notes: string[] = [];
  const byType = new Map<string, PlannedAgent>();
  for (const r of impact.recommendedPlan) {
    const type = r.agent.trim().toLowerCase();
    if (!ctx.knownTypes.includes(type) || type === "reviewer" || type === "recon") { notes.push(`Change Impact suggested "${r.agent}", which is not a tester type; left out.`); continue; }
    const crit = Array.isArray(r.successCriteria) ? r.successCriteria : [r.successCriteria];
    const prev = byType.get(type);
    if (prev) { prev.scope = [...new Set([...prev.scope, ...r.scope])]; prev.successCriteria = [...new Set([...prev.successCriteria, ...crit])]; prev.why = [prev.why, r.why].filter(Boolean).join(" "); }
    else byType.set(type, { type, scope: [...r.scope], successCriteria: crit.filter(Boolean), why: r.why });
  }
  if (!byType.has("smoke")) byType.set("smoke", smoke(ctx, "Every PR run starts with one journey on the new build."));
  addCodeMapPages(s, byType, ctx, notes);
  const features = [...impact.changedAreas.flatMap((a) => a.features), ...impact.blastRadius.map((b) => b.feature)];
  const cases = matchCases(ctx.cases, features, impact.regressionCases);
  if (cases.length && !byType.has("regression")) {
    byType.set("regression", { type: "regression", scope: cases.map((c) => c.name), successCriteria: ["each saved case is replayed step by step on the head build and passes"], why: `Saved cases for touched features: ${list(cases.map((c) => c.name))}.` });
  } else if (cases.length) {
    const r = byType.get("regression")!;
    r.scope = [...new Set([...r.scope, ...cases.map((c) => c.name)])];
  }
  const missing = impact.regressionCases.filter((n) => !cases.some((c) => c.name.toLowerCase() === n.toLowerCase()));
  if (missing.length) notes.push(`Change Impact named regression cases that are not saved: ${list(missing)}.`);
  // Smoke first, then the rest in the order Change Impact gave them.
  const agents = [byType.get("smoke")!, ...[...byType.values()].filter((a) => a.type !== "smoke")];
  return withAllowed({ kind: s.kind, source: "change-impact", risk: impact.risk, riskReason: impact.riskReason, agents, regressionCases: cases.map((c) => c.name), fixHints: impact.fixHints, notes });
}

/** When Change Impact cannot finish, test every critical flow rather than guess what is safe. */
export function fallbackPlan(s: ChangeSummary, ctx: PlanContext, why: string): ChangePlan {
  const flows = ctx.criticalFlows.length ? ctx.criticalFlows : ["the main journey"];
  const cases = ctx.cases;
  const agents: PlannedAgent[] = [
    smoke(ctx, "Every PR run starts with one journey on the new build."),
    { type: "functional", scope: flows.map((f) => `${f} (${ctx.url})`), successCriteria: ["each critical flow works with valid, empty and boundary input", "totals, dates and messages match what was entered"], why: "The change could not be mapped, so every critical flow is in scope." },
    { type: "end-to-end", scope: flows, successCriteria: ["each critical flow completes end to end and the result shows where the user expects it"], why: "The change could not be mapped." },
  ];
  if (cases.length) agents.push({ type: "regression", scope: cases.map((c) => c.name), successCriteria: ["each saved case passes on the head build"], why: "Every saved case, since the blast radius is unknown." });
  const notes = [`Fallback plan: ${why}`];
  const byType = new Map(agents.map((a) => [a.type, a]));
  addCodeMapPages(s, byType, ctx, notes);
  return withAllowed({ kind: s.kind, source: "fallback", risk: "High", riskReason: `Change Impact did not finish (${why}), so the whole app is treated as touched.`, agents: [...byType.values()], regressionCases: cases.map((c) => c.name), fixHints: {}, notes });
}

// ---------- the PR itself ----------

/** What a PR run knows about the change (run.json `pr`). */
export interface PrInfo {
  number?: number; title?: string; url?: string; body?: string; author?: string;
  /** owner/name on GitHub, when known. */
  repository?: string;
  base: string; head: string; baseSha: string; headSha: string;
  /** The build testers open. */
  headUrl: string;
  /** The build before the change, for checking whether a bug was already there. */
  baseUrl?: string;
}

// ---------- files in the run folder ----------

export interface ChangeRecord { summary: ChangeSummary; plan: ChangePlan | null; impact?: ChangeImpactT; status: "planned" | "needs-change-impact" }

export function saveChange(dir: string, rec: ChangeRecord) {
  writeFileSync(join(dir, "change-impact.json"), JSON.stringify(rec, null, 2));
  writeFileSync(join(dir, "change-impact.md"), changeMarkdown(rec));
}

export function readChange(dir: string): ChangeRecord | null {
  const f = join(dir, "change-impact.json");
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, "utf8")) as ChangeRecord; } catch { return null; }
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

export function changeMarkdown(rec: ChangeRecord) {
  const { summary: s, plan, impact } = rec;
  const lines = [
    `# What changed`, "",
    `\`${s.base}\` (${s.baseSha.slice(0, 7)}) to \`${s.head}\` (${s.headSha.slice(0, 7)})${s.headTitle ? `: ${s.headTitle}` : ""}`, "",
    `${s.files.length} file(s), +${s.additions} / -${s.deletions}. Code ${s.counts.code}, styles ${s.counts.style}, docs ${s.counts.docs}, noise ${s.counts.noise}.`, "",
    "| File | Change | Lines | Kind |", "|---|---|---|---|",
    ...s.files.map((f) => `| ${cell(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)} | ${f.status} | ${f.binary ? "binary" : `+${f.additions} / -${f.deletions}`} | ${f.class} |`),
  ];
  if (s.codeMap) {
    const cm = s.codeMap;
    lines.push("", `## Pages the change reaches (${cm.engine})`, "");
    if (cm.routes.length) lines.push("| Page or endpoint | Served by | Reached through |", "|---|---|---|",
      ...cm.routes.slice(0, 40).map((r) => `| ${cell(routeLabel(r))} | ${cell(`${r.file}:${r.line}`)} | ${cell(r.via.length ? r.via.slice(0, 4).join(" ← ") : "changed directly")} |`));
    else lines.push(cm.mapped ? "The map found no page or endpoint that reaches the changed code." : "None of the changed files are in the map.");
    if (cm.routes.length > 40) lines.push("", `And ${cm.routes.length - 40} more.`);
    if (cm.notInMap.length) lines.push("", `Not in the map: ${list(cm.notInMap, 8)}.`);
    lines.push(...cm.notes.flatMap((n) => ["", `> ${n}`]));
  }
  if (impact?.changedAreas.length) {
    lines.push("", "## What each change does", "", "| File | Features | Risk | What changed |", "|---|---|---|---|",
      ...impact.changedAreas.filter((a) => !a.noise).map((a) => `| ${cell(a.file)} | ${cell(a.features.join(", "))} | ${a.risk} | ${cell(a.summary)} |`));
  }
  if (!plan) {
    lines.push("", "## Plan", "", "Waiting for the Change Impact agent to map this change to features.");
    return lines.join("\n") + "\n";
  }
  lines.push("", "## Plan", "", `**Risk: ${plan.risk}.** ${plan.riskReason}`, "",
    `Planned by ${plan.source === "code" ? "Tripwire's rules" : plan.source === "change-impact" ? "the Change Impact agent" : "the fallback rule"}. Only these agents run, plus the Reviewer, who checks every bug again on the base branch.`, "",
    "| Agent | Scope | Why |", "|---|---|---|",
    ...plan.agents.map((a) => `| ${a.type} | ${cell(a.scope.join("; "))} | ${cell(a.why)} |`));
  const hints = Object.entries(plan.fixHints);
  if (hints.length) lines.push("", "## Where bugs would come from", "", ...hints.map(([file, h]) => `- \`${file}\`: ${[h.features.join(", "), h.functions.length ? `(${h.functions.join(", ")})` : "", h.check ? `check ${h.check}` : ""].filter(Boolean).join(" ")}`));
  if (plan.notes.length) lines.push("", ...plan.notes.map((n) => `> ${n}`));
  return lines.join("\n") + "\n";
}

// ---------- the verdict ----------

export type PrVerdict = "PASS" | "WARN" | "FAIL" | "INCOMPLETE";
export interface VerdictBug { id: string; title: string; severity?: string; type: string; duplicateOf?: string; onBase?: string }

/**
 * PR verdicts count only bugs this change introduced. A bug the Reviewer reproduced on the base
 * build was already there, so it is listed but never fails the PR.
 * FAIL: a new confirmed High or Critical. WARN: only new Medium or Low. PASS: no new bugs.
 * INCOMPLETE: the run did not finish and nothing proves a FAIL, so Tripwire cannot vouch for it.
 */
export function prVerdict<B extends VerdictBug>(board: B[], opts: { finished: boolean }) {
  const bugs = board.filter((e) => e.type === "bug" && !e.duplicateOf);
  const onBase = bugs.filter((e) => e.onBase === "reproduces");
  const fresh = bugs.filter((e) => e.onBase !== "reproduces");
  const blocking = fresh.filter((e) => e.severity === "High" || e.severity === "Critical");
  const unchecked = blocking.filter((e) => !e.onBase || e.onBase === "not checked");
  const verdict: PrVerdict = blocking.length ? "FAIL" : !opts.finished ? "INCOMPLETE" : fresh.length ? "WARN" : "PASS";
  const reason = verdict === "FAIL" ? `${blocking.length} new ${blocking.length === 1 ? "bug" : "bugs"} at High or Critical (${blocking.map((b) => b.id).join(", ")}).`
    : verdict === "INCOMPLETE" ? "The run did not finish, so Tripwire cannot vouch for this change."
    : verdict === "WARN" ? `${fresh.length} new ${fresh.length === 1 ? "bug" : "bugs"} at Medium or Low, nothing serious.`
    : "No new bugs.";
  const notes = [
    ...(onBase.length ? [`${onBase.length} confirmed ${onBase.length === 1 ? "bug was" : "bugs were"} already on the base branch (${onBase.map((b) => b.id).join(", ")}), so ${onBase.length === 1 ? "it does" : "they do"} not count against this change.`] : []),
    ...(unchecked.length ? [`${unchecked.map((b) => b.id).join(", ")} ${unchecked.length === 1 ? "was" : "were"} not checked on the base build, so ${unchecked.length === 1 ? "it counts" : "they count"} as new.`] : []),
  ];
  return { verdict, reason, fresh, onBase, blocking, notes };
}

/** PASS and WARN let the merge through; FAIL and INCOMPLETE block it. */
export const verdictPasses = (v: string) => v === "PASS" || v === "WARN";
