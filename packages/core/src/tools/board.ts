// Findings board, evidence and regression-case tools. Same board file and rules as
// Claude Code mode (board.ts): evidence gate, required fields, dedupe, merge priority.
import { z } from "zod";
import { boardState, Finding, isAuthority, postFinding } from "../board.ts";
import { listCases, saveCase } from "../cases.ts";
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
