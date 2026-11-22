// Turns a real run folder into the small, safe replay the site's hero plays on the QA Floor.
// usage: node packages/site/scripts/trim-run.mjs tripwire-runs/<run id>
// Allowlist only: timings, agent types, statuses, tool names, costs and severities are kept.
// Bug titles, tool outputs, model text, scopes, URLs, emails and file paths never leave the run folder.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const runDir = process.argv[2];
if (!runDir) { console.error("usage: node trim-run.mjs <run folder>"); process.exit(1); }
const lines = (f) => readFileSync(join(runDir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const rawEvents = lines("events.jsonl"), rawBoard = lines("board.jsonl");

const KEEP = {
  "run.started": () => ({ models: { lead: { model: "strong model" } } }),
  "agent.spawn": (e) => ({ agentType: e.agentType, tier: e.tier, stepBudget: e.stepBudget }),
  "agent.status": (e) => ({ status: e.status }),
  "agent.done": (e) => ({ status: e.status, stepsUsed: e.stepsUsed }),
  llm: (e) => ({ costUsd: e.costUsd, ...(Array.isArray(e.calls) ? { calls: e.calls.map(String) } : {}) }),
  tool: (e) => ({ tool: e.tool, ok: !!e.ok }),
  plan: (e) => ({ features: e.features, criticalFlows: e.criticalFlows }),
  compile: (e) => ({ verdict: e.verdict, confirmed: e.confirmed }),
  "run.finished": (e) => ({ verdict: e.verdict }),
};
const events = rawEvents.filter((e) => KEEP[e.type]).map((e) => ({ at: e.at, type: e.type, ...(e.agentId ? { agentId: e.agentId } : {}), ...KEEP[e.type](e) }));

// Older runs did not record which tools a model turn asked for. Fill it in from the tool events
// that follow, so desks show "testing" and "filing" instead of only "thinking".
for (let i = 0; i < events.length; i++) {
  const e = events[i];
  if (e.type !== "llm" || e.calls) continue;
  const calls = [];
  for (let j = i + 1; j < events.length; j++) {
    const n = events[j];
    if (n.agentId !== e.agentId) continue;
    if (n.type === "tool") calls.push(n.tool); else if (n.type === "llm" || n.type === "agent.done") break;
  }
  if (calls.length) e.calls = calls;
}

const board = rawBoard.map((b) => ({
  id: b.id, at: b.at, agent: b.agent, type: b.type, title: "",
  ...(b.severity ? { severity: b.severity } : {}), ...(b.duplicateOf ? { duplicateOf: b.duplicateOf } : {}), ...(b.reviewedBy ? { reviewedBy: b.reviewedBy } : {}),
}));

// Re-time: start at a fixed moment and cap quiet gaps, so the loop has no dead air.
const all = [...events, ...board].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
const BASE = Date.parse("2026-01-01T09:00:00.000Z"), MAX_GAP = 6000;
let prev = Date.parse(all[0].at), t = BASE;
for (const x of all) { const now = Date.parse(x.at); t += Math.min(Math.max(0, now - prev), MAX_GAP); prev = now; x.at = new Date(t).toISOString(); }

const outFile = join(dirname(fileURLToPath(import.meta.url)), "..", "replay", "courtside.json");
const json = JSON.stringify({ events, board });
for (const bad of ["@", "http", "evidence/", "password", "\\\\", "/api/"]) if (json.includes(bad)) { console.error(`Refusing to write: the trimmed replay still contains "${bad}".`); process.exit(1); }
writeFileSync(outFile, json);
console.log(`${events.length} events, ${board.length} board lines, ${(json.length / 1024).toFixed(0)} KB, ${Math.round((t - BASE) / 1000)} s of run time -> ${outFile}`);
