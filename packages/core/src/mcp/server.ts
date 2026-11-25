// Tripwire as a connector: an MCP server over stdio, so an AI tool the person already uses
// (Claude, Cursor and others that speak MCP) can run Tripwire's checks and read back what to fix.
// Nothing here calls a model: the checks are code, and the thinking is done by the tool that
// connects. Every address still goes through the project's allowlist.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { TripwireConfig } from "../config.ts";
import { boardState, currentRun, runsDir } from "../board.ts";
import { checkUrl } from "../config.ts";
import { Guard, KillSwitch, RateLimiter, Vault } from "../safety.ts";
import { siteCheck } from "../sitecheck.ts";
import { fixableBugs, fixPrompt } from "../fixprompt.ts";
import { buildReport } from "../reporting.ts";
import { listJourneys, replayJourney, saveJourneyResult } from "../journeys.ts";

export const CONNECTOR_TOOLS = ["tripwire_status", "tripwire_check_site", "tripwire_list_runs", "tripwire_list_bugs", "tripwire_get_bug", "tripwire_fix_prompt", "tripwire_report", "tripwire_replay_journeys"] as const;

const RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));
const fail = (m: string) => ({ content: [{ type: "text" as const, text: m }], isError: true });

/** The handlers, apart from the transport, so tests can call them directly. */
export function connectorHandlers(root: string, cfg: TripwireConfig) {
  const dirOf = (runId?: string) => {
    if (!runId) return currentRun(root);
    if (!RUN_ID.test(runId)) throw new Error(`"${runId}" is not a run id. Use tripwire_list_runs to see them.`);
    const dir = join(runsDir(root), runId);
    if (!existsSync(join(dir, "run.json"))) throw new Error(`No run ${runId}. Use tripwire_list_runs to see them.`);
    return dir;
  };
  const idOf = (dir: string) => dir.split(/[\\/]/).pop()!;
  const bugRow = (b: ReturnType<typeof fixableBugs>[number]) => ({ id: b.finding.id, severity: b.finding.severity, priority: b.finding.priority, title: b.finding.title, page: b.finding.page });
  let busy = false;

  return {
    status: async () => ({
      connected: true,
      message: `Tripwire is connected. Project "${cfg.name}", ${cfg.targets.length} address${cfg.targets.length === 1 ? "" : "es"} it may test. Try: "Use Tripwire to check the site."`,
      project: cfg.name,
      targets: cfg.targets.map((t) => ({ url: t.url, env: t.env })),
      note: "Tripwire only opens the targets listed here. To test another address, the owner adds it to targets in tripwire.config.ts.",
      tools: CONNECTOR_TOOLS,
    }),

    checkSite: async (i: { url?: string; maxPages?: number; phone?: boolean }) => {
      const url = i.url ?? cfg.targets[0].url;
      const allowed = checkUrl(url, cfg);
      if (!allowed.allowed) throw new Error(`${allowed.reason} Ask the owner to add it to targets in tripwire.config.ts.`);
      if (busy) throw new Error("A check is already running. Wait for it to finish.");
      busy = true;
      try {
        const r = await siteCheck({ root, cfg, url, maxPages: i.maxPages, phone: i.phone });
        return {
          runId: r.runId, target: r.target, verdict: r.verdict, seconds: r.seconds,
          pagesOpened: r.pages.length, linksTested: r.linksTested, counts: r.counts,
          findings: r.findings, notChecked: r.notChecked,
          next: r.findings.some((f) => f.type === "bug") ? "Call tripwire_fix_prompt for this run to get the bugs with steps, evidence and what to change, then fix them in the code." : "Nothing to fix from this check.",
        };
      } finally { busy = false; }
    },

    listRuns: async (i: { limit?: number }) => {
      const dir = runsDir(root);
      if (!existsSync(dir)) return { runs: [] };
      const ids = readdirSync(dir).filter((d) => RUN_ID.test(d) && existsSync(join(dir, d, "run.json"))).sort().reverse().slice(0, i.limit ?? 10);
      return { runs: ids.map((id) => {
        const meta = JSON.parse(readFileSync(join(dir, id, "run.json"), "utf8")) as Record<string, unknown>;
        const bugs = boardState(join(dir, id)).filter((f) => f.type === "bug" && !f.duplicateOf).length;
        return { runId: id, kind: meta.kind ?? "full", target: meta.target, status: meta.status, verdict: meta.verdict ?? null, bugs };
      }) };
    },

    listBugs: async (i: { runId?: string }) => {
      const dir = dirOf(i.runId);
      const needsReview = boardState(dir).filter((f) => f.type === "needs_review" && !f.duplicateOf).map((f) => ({ id: f.id, title: f.title, page: f.page }));
      return { runId: idOf(dir), bugs: fixableBugs(dir).map(bugRow), needsReview };
    },

    getBug: async (i: { id: string; runId?: string }) => {
      const dir = dirOf(i.runId);
      const b = fixableBugs(dir).find((x) => x.finding.id === i.id);
      if (!b) throw new Error(`No confirmed bug ${i.id} in run ${idOf(dir)}. Use tripwire_list_bugs.`);
      const f = b.finding;
      return {
        ...bugRow(b), element: f.element, environment: b.environment, reproduced: b.reproduced,
        stepsToReproduce: f.stepsToReproduce, expected: f.expected, actual: f.actual,
        fixGuide: b.guide,
        evidence: (f.evidence ?? []).map((e) => ({ kind: e.kind, file: join(dir, e.path).replace(/\\/g, "/"), caption: e.caption })),
      };
    },

    fixPrompt: async (i: { runId?: string; ids?: string[]; minSeverity?: "Critical" | "High" | "Medium" | "Low" }) => {
      const dir = dirOf(i.runId);
      const r = fixPrompt(dir, { ids: i.ids, minSeverity: i.minSeverity });
      return r.bugs ? r.prompt : `Run ${idOf(dir)} has no confirmed bugs to fix${i.ids?.length || i.minSeverity ? " that match" : ""}.`;
    },

    report: async (i: { runId?: string }) => {
      const dir = dirOf(i.runId);
      const r = await buildReport(dir, { pdf: true, clips: false });
      return { runId: idOf(dir), bugFiles: r.bugFiles, html: r.html?.replace(/\\/g, "/") ?? null, pdf: r.pdf?.file.replace(/\\/g, "/") ?? null, problems: r.errors };
    },

    replayJourneys: async (i: { runId?: string }) => {
      const dir = dirOf(i.runId);
      const found = listJourneys(dir);
      if (!found.length) return { runId: idOf(dir), journeys: [], note: "This run saved no journeys. A journey is saved when a tester names one and both browser engines agree on it." };
      const guard = new Guard(cfg), rate = new RateLimiter(), kill = new KillSwitch(), vault = Vault.fromConfig(cfg);
      const out = [];
      for (const j of found) {
        const r = await replayJourney({ journey: j.journey, baseUri: cfg.targets[0].url, guard, rate, kill, vault, runDir: dir });
        saveJourneyResult(j.file, r);
        const bad = r.passed ? undefined : r.steps.at(-1);
        out.push({ name: r.name, kind: r.kind, outcome: r.outcome, good: r.good, seconds: Math.round(r.ms / 100) / 10, ...(bad ? { stoppedAt: `step ${bad.n}: ${bad.detail}` } : {}) });
      }
      return { runId: idOf(dir), journeys: out };
    },
  };
}

/** Registers the tools and serves them over stdio until the client disconnects. */
export async function serveConnector(root: string, cfg: TripwireConfig, version = "0.0.0") {
  // stdout carries the protocol, so anything a library prints must go to stderr.
  console.log = (...a: unknown[]) => console.error(...a);
  const h = connectorHandlers(root, cfg);
  const server = new McpServer({ name: "tripwire-qa", version });
  const wrap = <I>(fn: (i: I) => Promise<unknown>) => async (i: I) => {
    try { const r = await fn(i); return typeof r === "string" ? text(r) : json(r); } catch (e) { return fail((e as Error).message.split("\n")[0]); }
  };
  const run = { runId: z.string().optional().describe("a run id from tripwire_list_runs; the latest run when left out") };

  server.registerTool("tripwire_status", { description: "Whether Tripwire is connected, which project it is set up for and which addresses it is allowed to test. Call this first, and whenever the person asks if Tripwire is connected.", inputSchema: {} }, wrap(h.status));
  server.registerTool("tripwire_check_site", {
    description: "Quick check of a site by code alone (no AI model, no cost): opens pages in a real browser and finds pages that do not load, links that lead nowhere, images that do not show, serious accessibility problems and controls that cannot be reached on a phone. Takes one to three minutes. Returns a run id and the findings. The address must be one of the project's allowed targets.",
    inputSchema: { url: z.string().optional().describe("where to start; the project's first target when left out"), maxPages: z.number().int().min(1).max(40).optional().describe("pages to open in the browser, default 8"), phone: z.boolean().optional().describe("also check the phone layout, default true") },
  }, wrap(h.checkSite));
  server.registerTool("tripwire_list_runs", { description: "Recent Tripwire runs with their verdict and bug count, newest first.", inputSchema: { limit: z.number().int().min(1).max(50).optional() } }, wrap(h.listRuns));
  server.registerTool("tripwire_list_bugs", { description: "The confirmed bugs of a run (id, severity, title, page), plus items that need a person to decide.", inputSchema: run }, wrap(h.listBugs));
  server.registerTool("tripwire_get_bug", { description: "One bug in full: steps to reproduce, expected, actual, the Fix Guide and the evidence files.", inputSchema: { id: z.string().describe("finding id, for example F-002"), ...run } }, wrap(h.getBug));
  server.registerTool("tripwire_fix_prompt", {
    description: "The bugs of a run written as fixing instructions for a coding assistant: each bug with its steps, expected, actual, where to look and how to retest. Use it to fix the bugs in the code. Only what was observed is in it.",
    inputSchema: { ...run, ids: z.array(z.string()).optional().describe("only these finding ids"), minSeverity: z.enum(["Critical", "High", "Medium", "Low"]).optional() },
  }, wrap(h.fixPrompt));
  server.registerTool("tripwire_report", { description: "Builds the run's report (bug files, report.html and report.pdf) and returns where the files are.", inputSchema: run }, wrap(h.report));
  server.registerTool("tripwire_replay_journeys", { description: "Replays the journeys a run saved, by code alone: says for each whether a flow still works or broke, or whether a bug is still there. Use it after a fix to check nothing else broke.", inputSchema: run }, wrap(h.replayJourneys));

  await server.connect(new StdioServerTransport());
}

/** What to paste into an MCP client's config to add Tripwire. */
export function connectorConfig(root: string, cliEntry: string) {
  return { mcpServers: { tripwire: { command: "node", args: [cliEntry.replace(/\\/g, "/"), "mcp", "serve"], env: { CLAUDE_PROJECT_DIR: root.replace(/\\/g, "/") } } } };
}
