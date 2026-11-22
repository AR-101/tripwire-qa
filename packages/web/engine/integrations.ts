// Connections: Jira, and MCP servers for tickets and run summaries (never for testing agents).
// Saved in the Integration table, encrypted (engine/secrets.ts). Settings win over .env and
// tripwire.config.ts; the dashboard shows where each value came from. Tokens and secret header
// or env values are write-only: they are never sent back to the browser.
import { z } from "zod";
import {
  buildReport, checkJira, checkServerConfig, describeServer, jiraSink, linksFor, loadConfig, mcpServers, notifyRun,
  pushTickets, pushableBugs, resolveJira, siteOrigin, suggestMapping, withMcp, withMcpSink, writeFeedback,
  type JiraOverride, type McpServerConfig, type PushResult, type TripwireConfig,
} from "@tripwire/core";
import { db } from "./db.ts";
import { decrypt, encrypt } from "./secrets.ts";
import { HttpError, ROOT, runDir } from "./paths.ts";
import { feedbackOf, serial } from "./reports.ts";
import { summarize } from "./runs.ts";

/** Shown in place of a secret value; sent back unchanged, it means "keep what is saved". */
export const KEEP = "••••••••";

async function rootConfig(): Promise<TripwireConfig> {
  try { return await loadConfig(ROOT); } catch { return { name: "", targets: [] }; }
}

async function rows(kind: "jira" | "mcp") {
  return db().integration.findMany({ where: { kind, projectId: null }, orderBy: { createdAt: "asc" } });
}
function open<T>(blob: string): T | undefined {
  try { return JSON.parse(decrypt(blob)) as T; } catch { return undefined; }
}

// ---------- Jira ----------

const NAME = z.string().trim().max(60);
const JiraBody = z.object({
  site: z.string().trim().max(200).optional(),
  email: z.string().trim().max(200).optional(),
  /** "" or missing: keep the saved token. null: remove it. */
  token: z.string().max(500).nullable().optional(),
  project: z.string().trim().max(20).regex(/^([A-Za-z][A-Za-z0-9_]{0,19})?$/, "a project key is letters and digits, like QA").optional(),
  issueType: NAME.optional(),
  labels: z.array(z.string().trim().max(60)).max(10).optional(),
  priorities: z.object({ Critical: NAME.optional(), High: NAME.optional(), Medium: NAME.optional(), Low: NAME.optional() }).optional(),
  maxAttachmentMb: z.number().min(1).max(100).optional(),
});
type JiraSaved = z.infer<typeof JiraBody> & { token?: string };

async function savedJira(): Promise<{ id?: string; v: JiraSaved }> {
  const r = (await rows("jira"))[0];
  return { id: r?.id, v: (r && open<JiraSaved>(r.config)) || {} };
}

/** Only the values a person actually set (empty fields fall back to .env and the config). */
function override(v: JiraSaved): JiraOverride {
  const o: JiraOverride = {};
  if (v.site) o.site = v.site;
  if (v.email) o.email = v.email;
  if (v.token) o.token = v.token;
  if (v.project) o.project = v.project;
  if (v.issueType) o.issueType = v.issueType;
  if (v.labels?.length) o.labels = v.labels;
  if (v.priorities) o.priorities = Object.fromEntries(Object.entries(v.priorities).filter(([, x]) => x)) as Record<string, string>;
  if (v.maxAttachmentMb) o.maxAttachmentMb = v.maxAttachmentMb;
  return o;
}

export async function jiraSettings(draft?: unknown) {
  const { v } = await savedJira();
  let merged = v;
  if (draft !== undefined) {
    const d = JiraBody.parse(draft);
    merged = { ...v, ...Object.fromEntries(Object.entries(d).filter(([k, x]) => x !== undefined && !(k === "token" && (x === "" || x === null)))) };
  }
  return resolveJira(await rootConfig(), process.env, override(merged));
}

/** What the browser may see: everything but the token. */
export async function jiraView() {
  const s = await jiraSettings();
  const { v } = await savedJira();
  return {
    site: s.site, email: s.email, tokenSet: !!s.token, project: s.project, issueType: s.issueType, labels: s.labels,
    priorities: s.priorities, maxAttachmentMb: s.maxAttachmentMb, sources: { ...s.sources, ...(s.token ? {} : { token: undefined }) },
    saved: Object.keys(override(v)),
    ready: !!(s.site && s.email && s.token && s.project),
  };
}

export async function saveJira(body: unknown) {
  const d = JiraBody.parse(body);
  if (d.site) {
    try { d.site = siteOrigin(d.site); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  if (d.email && !/^[^\s@]+@[^\s@]+$/.test(d.email)) throw new HttpError(400, "that does not look like an email address");
  if (d.token && (d.token.trim().length < 8 || /\s/.test(d.token.trim()))) throw new HttpError(400, "that does not look like a Jira API token");
  const { id, v } = await savedJira();
  const next: JiraSaved = { ...v };
  for (const k of ["site", "email", "project", "issueType", "labels", "priorities", "maxAttachmentMb"] as const) {
    if (d[k] !== undefined) (next as Record<string, unknown>)[k] = d[k] === "" ? undefined : d[k];
  }
  if (d.project) next.project = d.project.toUpperCase();
  if (d.token === null) delete next.token;
  else if (d.token) next.token = d.token.trim();
  const config = encrypt(JSON.stringify(next));
  if (id) await db().integration.update({ where: { id }, data: { config } });
  else await db().integration.create({ data: { kind: "jira", config } });
  return jiraView();
}

export async function deleteJira() {
  await db().integration.deleteMany({ where: { kind: "jira", projectId: null } });
  return jiraView();
}

/** Reads only. A draft (the form as typed) is checked without saving it. */
export async function testJira(draft?: unknown) {
  return checkJira(await jiraSettings(draft));
}

// ---------- MCP servers ----------

const Call = z.object({ tool: z.string().trim().min(1).max(120), args: z.record(z.string(), z.unknown()).default({}) });
const ServerBody = z.object({
  command: z.string().trim().max(300).optional(),
  args: z.array(z.string().max(1000)).max(40).optional(),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "env names are letters, digits and _"), z.string().max(4000)).optional(),
  cwd: z.string().trim().max(400).optional(),
  url: z.string().trim().max(400).optional(),
  headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,100}$/, "header names are letters, digits and -"), z.string().max(4000)).optional(),
  tickets: z.object({ create: Call, search: Call.optional() }).optional(),
  notify: Call.extend({ onFinish: z.boolean().optional() }).optional(),
  timeoutSec: z.number().int().min(5).max(300).optional(),
});
const SERVER_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

async function savedServers() {
  const out: Record<string, { id: string; server: McpServerConfig }> = {};
  for (const r of await rows("mcp")) {
    const v = open<{ name: string; server: McpServerConfig }>(r.config);
    if (v?.name) out[v.name] = { id: r.id, server: v.server };
  }
  return out;
}

/** Every server: tripwire.config.ts first, Settings over it by name. */
export async function allServers(): Promise<Record<string, { server: McpServerConfig; source: "settings" | "tripwire.config.ts" }>> {
  const cfg = await rootConfig();
  const out: Record<string, { server: McpServerConfig; source: "settings" | "tripwire.config.ts" }> = {};
  for (const [n, s] of Object.entries(mcpServers(cfg))) out[n] = { server: s, source: "tripwire.config.ts" };
  for (const [n, s] of Object.entries(await savedServers())) out[n] = { server: s.server, source: "settings" };
  return out;
}

const isRef = (v: string) => /^env:[A-Za-z_][A-Za-z0-9_]*$/.test(v.trim());
const mask = (m?: Record<string, string>) => (m ? Object.fromEntries(Object.entries(m).map(([k, v]) => [k, isRef(v) ? v : KEEP])) : undefined);

function publicServer(name: string, server: McpServerConfig, source: string) {
  return {
    name, source, runs: describeServer(server), problem: checkServerConfig(name, server),
    transport: server.url ? "http" : "stdio",
    server: { ...server, env: mask(server.env), headers: mask(server.headers) },
    tickets: server.tickets?.create?.tool ? { create: server.tickets.create.tool, search: server.tickets.search?.tool ?? null } : null,
    notify: server.notify?.tool ? { tool: server.notify.tool, onFinish: !!server.notify.onFinish } : null,
  };
}

export async function mcpList() {
  return Object.entries(await allServers()).map(([n, s]) => publicServer(n, s.server, s.source));
}

/** A server from the form: masked secrets keep their saved values. */
async function fromBody(name: string, body: unknown): Promise<McpServerConfig> {
  if (!SERVER_NAME.test(name)) throw new HttpError(400, "a server name is letters, digits, - and _ (up to 40)");
  const d = ServerBody.parse(body);
  const prev = (await allServers())[name]?.server;
  const keep = (m: Record<string, string> | undefined, old: Record<string, string> | undefined) =>
    m ? Object.fromEntries(Object.entries(m).filter(([, v]) => v !== "").map(([k, v]) => {
      if (v !== KEEP) return [k, v];
      if (old?.[k] === undefined) throw new HttpError(400, `${k} has no saved value to keep. Type the value, or "env:NAME" to read it from .env.`);
      return [k, old[k]];
    })) : undefined;
  const server: McpServerConfig = {
    ...(d.url ? { url: d.url, headers: keep(d.headers, prev?.headers) } : { command: d.command, args: d.args ?? [], env: keep(d.env, prev?.env), cwd: d.cwd || undefined }),
    tickets: d.tickets, notify: d.notify, timeoutSec: d.timeoutSec,
  };
  const problem = checkServerConfig(name, server);
  if (problem) throw new HttpError(400, problem);
  return server;
}

export async function saveMcp(name: string, body: unknown) {
  const server = await fromBody(name, body);
  const saved = (await savedServers())[name];
  const config = encrypt(JSON.stringify({ name, server }));
  if (saved) await db().integration.update({ where: { id: saved.id }, data: { config } });
  else await db().integration.create({ data: { kind: "mcp", config } });
  return publicServer(name, server, "settings");
}

export async function deleteMcp(name: string) {
  const saved = (await savedServers())[name];
  if (!saved) throw new HttpError(404, (await allServers())[name] ? `${name} comes from tripwire.config.ts. Edit it there.` : "no such server");
  await db().integration.delete({ where: { id: saved.id } });
  return { removed: name };
}

/** Starts the server (saved, or the form as typed), lists its tools and suggests a mapping. */
export async function mcpTools(name: string, draft?: unknown) {
  const server = draft !== undefined ? await fromBody(name, draft) : (await allServers())[name]?.server;
  if (!server) throw new HttpError(404, "no such server");
  const problem = checkServerConfig(name, server);
  if (problem) throw new HttpError(400, problem);
  try {
    const tools = await withMcp(name, server, (c) => c.tools(), { root: ROOT });
    return { name, runs: describeServer(server), tools: tools.map((t) => ({ name: t.name, description: (t.description ?? "").split("\n")[0].slice(0, 200), inputSchema: t.inputSchema })), suggest: suggestMapping(tools, server) };
  } catch (e) {
    throw new HttpError(502, (e as Error).message.slice(0, 500));
  }
}

// ---------- tickets for a run ----------

export async function ticketTargets() {
  const j = await jiraView();
  const servers = await allServers();
  return [
    { to: "jira", label: j.project ? `Jira ${j.project}${j.site ? ` at ${new URL(j.site).host}` : ""}` : "Jira", kind: "jira" as const, ready: j.ready, attachments: true,
      problem: j.ready ? null : "Connect Jira in Settings → Connections (site, email, token and project)." },
    ...Object.entries(servers).filter(([, s]) => s.server.tickets?.create?.tool).map(([n, s]) => {
      const problem = checkServerConfig(n, s.server);
      return { to: `mcp:${n}`, label: `${n} (MCP)`, kind: "mcp" as const, ready: !problem, attachments: false, problem };
    }),
  ];
}

const PushBody = z.object({
  action: z.enum(["preview", "push"]),
  to: z.string().regex(/^(jira|mcp:[a-z0-9][a-z0-9_-]{0,39})$/i, "to is jira or mcp:NAME"),
  findings: z.array(z.string().regex(/^F-\d{3,}$/)).max(200).optional(),
  onlyNew: z.boolean().optional(),
  traces: z.boolean().optional(),
});

/** The bugs a push would cover and the tickets each already has. */
export async function runTickets(id: string) {
  const dir = runDir(id);
  const feedback = await feedbackOf(id);
  const bugs = pushableBugs(dir, { feedback });
  const links = linksFor(dir, bugs.map((b) => b.finding.hash));
  return {
    targets: await ticketTargets(),
    pr: summarize(id).kind === "pr",
    bugs: bugs.map((b) => ({
      findingId: b.finding.id, title: b.finding.title, severity: b.finding.severity ?? null, onBase: b.finding.onBase ?? null,
      tickets: (links[b.finding.hash] ?? []).map((l) => ({ system: l.system, key: l.key, url: l.url && /^https?:\/\//.test(l.url) ? l.url : null, pending: l.pending.length })),
    })),
  };
}

export async function pushRun(id: string, body: unknown): Promise<PushResult> {
  const b = PushBody.parse(body);
  const dir = runDir(id);
  if (summarize(id).status === "running") throw new HttpError(409, "This run is still going. Push its bugs once it finishes.");
  const feedback = await feedbackOf(id);
  const opts = { dryRun: b.action === "preview", onlyNew: b.onlyNew, findings: b.findings, traces: b.traces, feedback };
  return serial(id, async () => {
    let res: PushResult;
    try {
      if (b.to === "jira") {
        const s = await jiraSettings();
        if (!(s.site && s.email && s.token && s.project)) throw new HttpError(400, "Jira is not connected yet. Add the site, email, token and project in Settings → Connections.");
        res = await pushTickets(dir, jiraSink(s), { ...opts, maxAttachmentMb: s.maxAttachmentMb });
      } else {
        const name = b.to.slice(4);
        const s = (await allServers())[name];
        if (!s) throw new HttpError(404, `no MCP server ${name}`);
        res = await withMcpSink(name, s.server, ROOT, (sink) => pushTickets(dir, sink, opts));
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, (e as Error).message.slice(0, 500));
    }
    // Bug files and report.html carry the ticket keys.
    if (!res.dryRun && (res.created || res.linked)) await buildReport(dir, { clips: false, pdf: false, feedback }).catch(() => undefined);
    return res;
  });
}

export async function notifyFor(id: string, name: string) {
  const s = (await allServers())[name];
  if (!s?.server.notify?.tool) throw new HttpError(404, `${name} has no notify mapping`);
  try { return await notifyRun(runDir(id), name, s.server, ROOT); } catch (e) { throw new HttpError(502, (e as Error).message.slice(0, 500)); }
}

/** Keeps feedback.json in the run folder in step with the dashboard, so the CLI sees "Not a bug" too. */
export async function mirrorFeedback(id: string) {
  try { writeFeedback(runDir(id), await feedbackOf(id)); } catch { /* the run folder is read-only or gone */ }
}

// ---------- GitHub (status only: the token lives in .env, the Action in the workflow) ----------

export function githubView() {
  return { tokenSet: !!(process.env.GITHUB_TOKEN || process.env.GH_TOKEN), source: process.env.GITHUB_TOKEN ? "GITHUB_TOKEN" : process.env.GH_TOKEN ? "GH_TOKEN" : null };
}
