// Findings board, evidence and regression-case tools. Same board file and rules as
// Claude Code mode (board.ts): evidence gate, required fields, dedupe, merge priority.
import { z } from "zod";
import { boardState, Finding, isAuthority, postFinding } from "../board.ts";
import { listCases, saveCase } from "../cases.ts";
import { AnswerInput, AttackInput, RulingInput, attackFinding, challengeBrief, defendFinding, judgeFinding, MAX_ATTACKS } from "../challenge.ts";
import { CHALLENGE_RUBRIC } from "../arena/rubric.ts";
import { defineTool } from "./registry.ts";

const FindingInput = Finding.omit({ agent: true, id: true, reviewedBy: true }).partial({ title: true, type: true }).describe("A finding. type=bug needs evidence, severity, priority, stepsToReproduce, expected and actual.");

export const boardTools = [
  defineTool({
    name: "findings.post",
    description: "Post a finding to the shared board. A bug with no evidence is stored as needs_review. Use `updates` with an existing id to add to it.",
    schema: FindingInput,
    run: async (i, ctx) => {
      const r = postFinding(ctx.runDir, { ...i, agent: ctx.agentId });
      return { id: r.entry.id, type: r.entry.type, gated: r.gated ? "no evidence: stored as needs_review" : undefined, duplicateOf: r.duplicateOf };
    },
  }),
  defineTool({
    name: "findings.review",
    description: "Lead and Reviewer only: judge a finding. Confirm, downgrade, reject (type observation), set severity or priority, merge it into another (duplicateOf), or add a fix guide. Your decision overrides testers.",
    schema: z.object({
      findingId: z.string(),
      decision: z.enum(["confirm", "downgrade", "reject", "merge", "edit"]),
      type: z.enum(["bug", "observation", "needs_review"]).optional(),
      severity: z.enum(["Critical", "High", "Medium", "Low"]).optional(),
      priority: z.enum(["P1", "P2", "P3", "P4"]).optional(),
      duplicateOf: z.string().optional(),
      reason: z.string().describe("one to three sentences naming the evidence"),
      reproduced: z.enum(["yes", "no", "intermittent"]).optional(),
      stepsToReproduce: z.array(z.string()).optional(),
      fixHint: z.string().optional().describe("where to look in the code, why, suggested change, how to retest, confidence"),
      evidence: Finding.shape.evidence.optional(),
      onBase: z.enum(["reproduces", "does not reproduce", "not checked"]).optional().describe("PR runs: did the same steps reproduce on the base build? A bug that reproduces there was already on the base branch and does not count against the PR."),
    }),
    run: async (i, ctx) => {
      if (!isAuthority(ctx.agentId)) throw new Error("only the Lead or a Reviewer can review findings. Post an observation or ask the Lead instead.");
      const type = i.decision === "reject" ? "observation" : i.decision === "confirm" ? "bug" : i.type;
      if (i.decision === "merge" && !i.duplicateOf) throw new Error("merge needs duplicateOf");
      const r = postFinding(ctx.runDir, {
        agent: ctx.agentId, updates: i.findingId, reviewedBy: ctx.agentId,
        ...(type ? { type } : {}), severity: i.severity, priority: i.priority, duplicateOf: i.duplicateOf,
        reproduced: i.reproduced, stepsToReproduce: i.stepsToReproduce, fixHint: i.fixHint, evidence: i.evidence ?? [],
        reviewNote: i.reason, onBase: i.onBase,
      });
      const state = boardState(ctx.runDir).find((e) => e.id === i.findingId)!;
      return { id: r.entry.id, type: state.type, severity: state.severity, duplicateOf: state.duplicateOf, reviewedBy: state.reviewedBy, onBase: state.onBase };
    },
  }),
  defineTool({
    name: "findings.attack",
    description: `Skeptic only: attack a finding before it can be confirmed. Up to ${MAX_ATTACKS} attacks, strongest first, each one specific and checkable. If you checked and found nothing wrong, pass no attacks and say why in \`none\`.`,
    schema: z.object({ findingId: z.string(), attacks: z.array(AttackInput).max(MAX_ATTACKS).default([]), none: z.string().min(15).optional().describe("only when there are no attacks: what you checked") }),
    run: async (i, ctx) => {
      if (!/^skeptic(-\d+)?$/.test(ctx.agentId)) throw new Error("only a Skeptic attacks findings. Post what you saw as an observation instead.");
      const s = attackFinding(ctx.runDir, ctx.agentId, i.findingId, i.attacks, i.none);
      return { findingId: i.findingId, attacks: s.attacks.map((a) => `${a.n}. [${a.level}] ${a.title}`) };
    },
  }),
  defineTool({
    name: "findings.defend",
    description: "Answer the attacks on a finding, one entry per attack: concede if the attack is right, or rebut with fresh evidence you just produced (re-run the step, take a screenshot or save the response). A rebuttal with no evidence is refused.",
    schema: z.object({ findingId: z.string(), answers: z.array(AnswerInput).min(1) }),
    run: async (i, ctx) => {
      if (/^(skeptic|reviewer)(-\d+)?$/.test(ctx.agentId)) throw new Error("the Skeptic attacks and the Reviewer judges. Neither defends.");
      const s = defendFinding(ctx.runDir, ctx.agentId, i.findingId, i.answers);
      return { findingId: i.findingId, attacks: s.attacks.map((a) => `${a.n}. [${a.level}] ${a.state}`) };
    },
  }),
  defineTool({
    name: "findings.judge",
    description: "Reviewer only: rule on a challenged finding. Re-run it yourself first and attach the fresh evidence. Score each rubric criterion 0 to 10, and rule on every rebuttal (rebutted only if it is right). Tripwire's rules decide the outcome from your scores: not reproduced with fresh evidence, or a FATAL attack not beaten, means it is not confirmed.",
    schema: z.object({
      findingId: z.string(),
      reproduced: z.boolean().describe("did it happen again when you re-ran it from a clean start?"),
      freshEvidence: z.array(z.string()).default([]).describe("run-relative paths of the evidence you just produced"),
      scores: z.object(Object.fromEntries(CHALLENGE_RUBRIC.criteria.map((c) => [c.id, z.number().min(0).max(10).describe(c.question)])) as Record<string, z.ZodNumber>),
      rulings: z.array(RulingInput).default([]),
      severity: z.enum(["Critical", "High", "Medium", "Low"]).optional().describe("set it if the attacks showed the severity was wrong"),
      reason: z.string().min(15).describe("one to three sentences naming the evidence"),
    }),
    run: async (i, ctx) => {
      if (!/^reviewer(-\d+)?$/.test(ctx.agentId)) throw new Error("only a Reviewer judges a challenge.");
      return judgeFinding(ctx.runDir, ctx.agentId, i.findingId, i);
    },
  }),
  defineTool({
    name: "findings.challenge",
    description: "Read the challenge on one or more findings: the claim, its evidence, every attack and every answer so far.",
    schema: z.object({ findingIds: z.array(z.string()).min(1).max(8) }),
    run: async (i, ctx) => challengeBrief(ctx.runDir, i.findingIds),
  }),
  defineTool({
    name: "findings.list",
    description: "Read the board so you do not refile what others already found.",
    schema: z.object({ type: z.enum(["bug", "observation", "needs_review"]).optional() }),
    run: async (i, ctx) => boardState(ctx.runDir)
      .filter((e) => !i.type || e.type === i.type)
      .map((e) => ({ id: e.id, agent: e.agent, type: e.type, severity: e.severity, title: e.title, page: e.page, duplicateOf: e.duplicateOf })),
  }),
  defineTool({
    name: "evidence.attach",
    description: "Attach an evidence file (from browser.screenshot, a11y.scan, api.request save, etc.) to an existing finding.",
    schema: z.object({
      findingId: z.string(),
      kind: z.enum(["screenshot", "video", "trace", "console", "network", "http", "scan"]).describe("scan = a saved check result such as a11y.scan or layout.check JSON"),
      path: z.string(),
      caption: z.string().optional(),
    }),
    run: async (i, ctx) => {
      const r = postFinding(ctx.runDir, { agent: ctx.agentId, updates: i.findingId, evidence: [{ kind: i.kind, path: i.path, caption: i.caption }] });
      return { attached: i.path, to: r.entry.id };
    },
  }),
  defineTool({
    name: "test.saveCase",
    description: "Save a flow that passed as a regression case for future runs.",
    schema: z.object({ name: z.string(), steps: z.array(z.string()).min(1), lastResult: z.enum(["passed", "failed"]).default("passed"), tags: z.array(z.string()).default([]) }),
    run: async (i, ctx) => {
      const saved = saveCase(ctx.root, { ...i, project: ctx.cfg.name, lastRunAt: new Date().toISOString(), lastRunId: ctx.runDir.split(/[\\/]/).pop(), savedBy: ctx.agentId });
      return { saved: `tripwire-runs/cases/${saved.id}.json`, total: listCases(ctx.root).length };
    },
  }),
];
