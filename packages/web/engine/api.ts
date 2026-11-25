// The dashboard's HTTP API. Every route is local (the server binds 127.0.0.1); server.ts
// refuses other Host headers (DNS rebinding) and cross-site writes before a request gets here.
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZodError } from "zod";
import { browserEngines, connectorConfig, CONNECT_CLIENTS, ENGINES, fixPrompt, installHint, listCases, verifyConnector } from "@tripwire/core";
import { db } from "./db.ts";
import { HttpError, ROOT, runDir, WEB_DIR } from "./paths.ts";
import { configAccounts, createProject, deleteProject, getProject, listProjects, publicProject, updateProject } from "./projects.ts";
import { activeRuns, ask, branches, listRuns, prComment, readText, runDetail, startRun, stopRun, summarize, timeline } from "./runs.ts";
import { ollamaModels, setKey, setModelDefaults, setOllamaUrl, setRunDefaults, view } from "./settings.ts";
import { getPlaybook, listPlaybooks, savePlaybook, syncAgents } from "./playbooks.ts";
import { streamRun } from "./tail.ts";
import { replaySaved, savedJourneys } from "./journeys.ts";
import { serveRunFile } from "./files.ts";
import { buildRunReport, reportStatus, sendPack, sendPdf } from "./reports.ts";
import { deleteJira, deleteMcp, githubView, jiraView, mcpList, mcpTools, mirrorFeedback, notifyFor, pushRun, runTickets, saveJira, saveMcp, testJira } from "./integrations.ts";

type Ctx = { req: IncomingMessage; res: ServerResponse; params: string[]; url: URL; body: () => Promise<any> };
type Handler = (c: Ctx) => unknown | Promise<unknown>;

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<unknown> {
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) throw new HttpError(415, "send JSON (Content-Type: application/json)");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, "request too large");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, "body is not valid JSON"); }
}

const routes: [string, RegExp, Handler][] = [];
const route = (method: string, path: string, h: Handler) => {
  const re = new RegExp("^" + path.replace(/:rest\*/g, "(.+)").replace(/:[a-z]+/gi, "([^/]+)") + "$");
  routes.push([method, re, h]);
};

// ----- health -----
route("GET", "/api/health", () => ({ ok: true, root: ROOT, active: activeRuns() }));

// ----- projects -----
route("GET", "/api/projects", async () => {
  const runs = listRuns();
  const fromConfig = await configAccounts();
  return (await listProjects()).map((p) => {
    const mine = runs.filter((r) => r.projectId === p.id || (!r.projectId && r.project === p.name));
    return { ...p, testAccounts: p.source === "config" ? fromConfig : p.testAccounts, runs: mine.length, lastRun: mine[0] ?? null };
  });
});
route("POST", "/api/projects", async (c) => createProject(await c.body()));
route("GET", "/api/projects/:id", async (c) => {
  const p = publicProject(await getProject(c.params[0]));
  const testAccounts = p.source === "config" ? await configAccounts() : p.testAccounts;
  return { ...p, testAccounts, runs: listRuns().filter((r) => r.projectId === p.id || (!r.projectId && r.project === p.name)) };
});
route("PUT", "/api/projects/:id", async (c) => updateProject(c.params[0], await c.body()));
route("DELETE", "/api/projects/:id", (c) => deleteProject(c.params[0]));

// ----- runs -----
route("GET", "/api/runs", () => listRuns());
route("POST", "/api/runs", async (c) => startRun(await c.body()));
route("GET", "/api/runs/active", () => activeRuns());
route("GET", "/api/runs/:id", (c) => runDetail(c.params[0]));
route("GET", "/api/runs/:id/summary", (c) => summarize(c.params[0]));
route("GET", "/api/runs/:id/timeline", (c) => timeline(c.params[0]));
route("GET", "/api/runs/:id/stream", (c) => { streamRun(c.params[0], c.req, c.res); return STREAMING; });
route("POST", "/api/runs/:id/stop", (c) => stopRun(c.params[0]));
route("POST", "/api/runs/:id/ask", async (c) => ask(c.params[0], String((await c.body())?.question ?? "")));
route("GET", "/api/runs/:id/text/:rest*", (c) => {
  const rel = decodeURIComponent(c.params[1]);
  if (!["report.md", "plan.md", "coverage.md"].includes(rel) && !rel.startsWith("bugs/")) throw new HttpError(404, "no such file");
  return { text: readText(c.params[0], rel as "report.md") };
});
route("GET", "/api/runs/:id/files/:rest*", (c) => { serveRunFile(c.params[0], c.params[1], c.req, c.res); return STREAMING; });
route("HEAD", "/api/runs/:id/files/:rest*", (c) => { serveRunFile(c.params[0], c.params[1], c.req, c.res); return STREAMING; });
// ----- report, PDF and handoff pack -----
route("GET", "/api/runs/:id/fix-prompt", (c) => {
  const r = fixPrompt(runDir(c.params[0]));
  if (!r.bugs) throw new HttpError(404, "This run has no confirmed bugs to fix.");
  return r;
});
route("GET", "/api/runs/:id/report/status", (c) => reportStatus(c.params[0]));
route("POST", "/api/runs/:id/report/build", async (c) => buildRunReport(c.params[0], { pdf: (await c.body())?.pdf !== false }));
route("GET", "/api/runs/:id/report.pdf", async (c) => { await sendPdf(c.params[0], c.req, c.res); return STREAMING; });
route("GET", "/api/runs/:id/handoff.zip", async (c) => { await sendPack(c.params[0], c.url.searchParams.get("traces") !== "0", c.res); return STREAMING; });
/** Playwright traces in the run's evidence folder (agent-trace-<ms>.zip), newest first. */
route("GET", "/api/runs/:id/traces", (c) => {
  const dir = join(runDir(c.params[0]), "evidence");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => /^([a-z0-9][a-z0-9-]*)-trace-(\d+)\.zip$/i.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ path: `evidence/${m[0]}`, agent: m[1], at: new Date(Number(m[2])).toISOString() }))
    .sort((a, b) => b.at.localeCompare(a.at));
});

// ----- feedback (Mark not a bug) -----
route("PUT", "/api/runs/:id/findings/:fid/feedback", async (c) => {
  const [id, fid] = c.params;
  runDir(id);
  if (!/^F-\d{3,}$/.test(fid)) throw new HttpError(404, "no such finding");
  const b = (await c.body()) as { verdict?: string; reason?: string };
  if (b.verdict !== "not_a_bug" && b.verdict !== "confirmed") throw new HttpError(400, "verdict is not_a_bug or confirmed");
  const s = summarize(id);
  const projectId = s.projectId ?? (await db().project.findFirst({ where: { name: s.project } }))?.id ?? null;
  await db().run.upsert({
    where: { id },
    create: { id, projectId, kind: s.kind, mode: s.mode, status: s.status, verdict: s.verdict, costUsd: s.costUsd ?? 0 },
    update: {},
  });
  const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 1000) : null;
  const f = await db().feedback.upsert({
    where: { runId_findingId: { runId: id, findingId: fid } },
    create: { runId: id, findingId: fid, verdict: b.verdict, reason },
    update: { verdict: b.verdict, reason },
  });
  await mirrorFeedback(id);
  return { findingId: f.findingId, verdict: f.verdict, reason: f.reason };
});
route("DELETE", "/api/runs/:id/findings/:fid/feedback", async (c) => {
  const [id, fid] = c.params;
  runDir(id);
  await db().feedback.deleteMany({ where: { runId: id, findingId: fid } });
  await mirrorFeedback(id);
  return { removed: true };
});

// ----- engines, providers, settings -----
route("GET", "/api/engines", async () => {
  const engines = await browserEngines();
  const missing = ENGINES.filter((e) => !engines[e]);
  return { engines, install: missing.length ? installHint(missing) : null };
});
route("GET", "/api/providers", async () => ({ ...(await view()), ollama: await ollamaModels() }));
route("GET", "/api/settings", () => view());
route("PUT", "/api/settings/keys/:provider", async (c) => { await setKey(c.params[0], String((await c.body())?.value ?? "")); return view(); });
route("DELETE", "/api/settings/keys/:provider", async (c) => { await setKey(c.params[0], null); return view(); });
route("PUT", "/api/settings/ollama", async (c) => { const u = (await c.body())?.url; await setOllamaUrl(u ? String(u) : null); return { ...(await view()), ollama: await ollamaModels() }; });
route("PUT", "/api/settings/models", async (c) => { await setModelDefaults(await c.body()); return view(); });
route("PUT", "/api/settings/run-defaults", async (c) => { await setRunDefaults(await c.body()); return view(); });

// ----- connections: Jira and MCP servers (tickets and run summaries only) -----
// Tripwire as a connector for the person's own AI tool: the settings to paste, and a real connection test.
const CLI_ENTRY = join(WEB_DIR, "..", "cli", "src", "index.ts");
route("GET", "/api/connector", () => ({
  config: JSON.stringify(connectorConfig(ROOT, CLI_ENTRY), null, 2),
  command: "pnpm tripwire connect",
  clients: Object.entries(CONNECT_CLIENTS).map(([id, c]) => ({ id, name: c.name, file: c.file.replace(/\\/g, "/"), after: c.after })),
}));
route("POST", "/api/connector/check", async () => {
  const r = await verifyConnector(ROOT, CLI_ENTRY);
  return { connected: r.ok, reason: r.reason, project: r.project, targets: r.targets?.length ?? 0, tools: r.tools?.length ?? 0, seconds: Math.round(r.ms / 100) / 10 };
});
route("GET", "/api/integrations/jira", () => jiraView());
route("GET", "/api/integrations/github", () => githubView());
route("PUT", "/api/integrations/jira", async (c) => saveJira(await c.body()));
route("DELETE", "/api/integrations/jira", () => deleteJira());
route("POST", "/api/integrations/jira/check", async (c) => testJira((await c.body())?.draft));
route("GET", "/api/integrations/mcp", () => mcpList());
route("PUT", "/api/integrations/mcp/:name", async (c) => saveMcp(c.params[0], await c.body()));
route("DELETE", "/api/integrations/mcp/:name", (c) => deleteMcp(c.params[0]));
route("GET", "/api/integrations/mcp/:name/tools", (c) => mcpTools(c.params[0]));
route("POST", "/api/integrations/mcp/:name/tools", async (c) => mcpTools(c.params[0], (await c.body())?.draft));
route("GET", "/api/runs/:id/tickets", (c) => runTickets(c.params[0]));
route("POST", "/api/runs/:id/tickets", async (c) => pushRun(c.params[0], await c.body()));
route("POST", "/api/runs/:id/notify", async (c) => notifyFor(c.params[0], String((await c.body())?.server ?? "")));

// ----- playbooks -----
route("GET", "/api/playbooks", () => listPlaybooks());
route("POST", "/api/playbooks/sync", () => syncAgents());
route("GET", "/api/playbooks/:rest*", (c) => getPlaybook(decodeURIComponent(c.params[0])));
route("PUT", "/api/playbooks/:rest*", async (c) => savePlaybook(decodeURIComponent(c.params[0]), (await c.body())?.content));

// ----- regression library and pull requests -----
route("GET", "/api/regression", () => {
  const runs = listRuns();
  return listCases(ROOT).map((c) => ({ ...c, lastRun: c.lastRunId ? runs.find((r) => r.id === c.lastRunId) ?? null : null }));
});
route("GET", "/api/journeys", () => savedJourneys());
route("POST", "/api/journeys/replay", async (c) => replaySaved(await c.body()));
route("POST", "/api/regression/run", async (c) => startRun({ ...(await c.body()), kind: "regression" }));
route("GET", "/api/pulls", () => listRuns().filter((r) => r.kind === "pr"));
route("GET", "/api/runs/:id/pr/comment", (c) => prComment(c.params[0]));
route("GET", "/api/git/branches", (c) => branches(c.url.searchParams.get("repo")));
route("GET", "/api/github/workflow", () => {
  const f = join(ROOT, "examples", "github", "tripwire.yml");
  return { path: "examples/github/tripwire.yml", yaml: existsSync(f) ? readFileSync(f, "utf8") : null };
});

const STREAMING = Symbol("streaming");

export async function handleApi(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const method = req.method ?? "GET";
  let matchedPath = false;
  try {
    for (const [m, re, h] of routes) {
      const hit = re.exec(url.pathname);
      if (!hit) continue;
      matchedPath = true;
      if (m !== method) continue;
      const out = await h({ req, res, url, params: hit.slice(1), body: () => readBody(req) });
      if (out === STREAMING) return;
      return sendJson(res, 200, out ?? {});
    }
    return sendJson(res, matchedPath ? 405 : 404, { error: matchedPath ? "method not allowed" : "no such endpoint" });
  } catch (e) {
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    if (e instanceof ZodError) return sendJson(res, 400, { error: e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "), issues: e.issues });
    const msg = (e as Error)?.message ?? String(e);
    console.error(`[api] ${method} ${url.pathname}: ${msg}`);
    return sendJson(res, 500, { error: msg.slice(0, 500) });
  }
}
