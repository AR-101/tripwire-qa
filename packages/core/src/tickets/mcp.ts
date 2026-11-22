// MCP trackers and chat as ticket sinks (spec 16: tickets and notifications only).
// The server's own tool files the ticket; Tripwire fills its arguments from a template:
//   tickets: { create: { tool: "create_issue", args: { title: "{{title}}", description: "{{body}}", teamId: "ABC" } },
//              search: { tool: "search_issues", args: { query: "{{marker}}" } } }
//   notify:  { tool: "post_message", args: { channel: "#qa", text: "{{summary}}" } }
// MCP has no general way to upload files, so the body lists the evidence and the run folder instead.
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { McpConnection, type McpCall, type McpServerConfig, type McpToolInfo } from "../mcp/client.ts";
import { boardState } from "../board.ts";
import type { TripwireConfig } from "../config.ts";
import { ticketMarkdown, type TicketDoc } from "./doc.ts";
import type { TicketSink } from "./push.ts";

export const TICKET_FIELDS = ["title", "body", "severity", "priority", "page", "marker", "runId", "findingId"] as const;
export const NOTIFY_FIELDS = ["summary", "verdict", "runId", "project", "bugCount", "reportPath"] as const;

/** Replaces {{field}} in every string of a JSON template. Unknown fields are an error, not silence. */
export function fillTemplate(template: unknown, values: Record<string, string>, where = "args"): unknown {
  if (typeof template === "string") {
    return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, k: string) => {
      if (!(k in values)) throw new Error(`${where}: unknown template field {{${k}}}. Use ${Object.keys(values).map((v) => `{{${v}}}`).join(", ")}.`);
      return values[k];
    });
  }
  if (Array.isArray(template)) return template.map((t, i) => fillTemplate(t, values, `${where}[${i}]`));
  if (template && typeof template === "object") return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, fillTemplate(v, values, `${where}.${k}`)]));
  return template;
}

const TITLE = /^(title|summary|name|subject|headline)$/i;
const BODY = /^(description|body|content|text|message|details|markdown)$/i;
const QUERY = /^(query|q|search|text|term|jql|filter)$/i;

/**
 * A starting template from a tool's input schema: title-like fields get {{title}}, body-like get
 * {{body}} (or {{summary}} for notify). Required fields with no match are listed for a person to fill.
 */
export function suggestArgs(tool: McpToolInfo, purpose: "create" | "search" | "notify") {
  const props = (tool.inputSchema?.properties ?? {}) as Record<string, any>;
  const required = new Set<string>(tool.inputSchema?.required ?? []);
  const args: Record<string, unknown> = {};
  const needs: string[] = [];
  for (const [name, schema] of Object.entries(props)) {
    const isString = !schema?.type || schema.type === "string" || (Array.isArray(schema.type) && schema.type.includes("string"));
    let v: string | undefined;
    if (isString && purpose === "create") v = TITLE.test(name) ? "{{title}}" : BODY.test(name) ? "{{body}}" : undefined;
    if (isString && purpose === "search") v = QUERY.test(name) ? "{{marker}}" : undefined;
    if (isString && purpose === "notify") v = BODY.test(name) ? "{{summary}}" : TITLE.test(name) ? "Tripwire QA: {{verdict}}" : undefined;
    if (v) args[name] = v;
    else if (required.has(name)) { args[name] = schema?.type === "number" || schema?.type === "integer" ? 0 : schema?.type === "boolean" ? false : ""; needs.push(name); }
  }
  return { args, needs };
}

const KEY_FIELDS = ["key", "identifier", "number", "id", "issueKey", "issue_key", "ticket"];
const URL_FIELDS = ["url", "html_url", "htmlUrl", "link", "permalink", "web_url", "webUrl"];

/** The ticket's key and URL from a tool result: structured fields first, then the text. */
export function extractTicket(result: { text: string; structured?: unknown }): { key?: string; url?: string } {
  const out: { key?: string; url?: string } = {};
  const walk = (o: any, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 3) return;
    for (const k of KEY_FIELDS) if (!out.key && (typeof o[k] === "string" || typeof o[k] === "number") && String(o[k]).trim()) out.key = String(o[k]);
    for (const k of URL_FIELDS) if (!out.url && typeof o[k] === "string" && /^https?:\/\//.test(o[k])) out.url = o[k];
    for (const v of Object.values(o)) if (v && typeof v === "object") walk(v, depth + 1);
  };
  walk(result.structured);
  if (!out.key || !out.url) {
    try { walk(JSON.parse(result.text)); } catch { /* plain text */ }
  }
  if (!out.url) out.url = /https?:\/\/[^\s)<>"']+/.exec(result.text)?.[0]?.replace(/[.,;:]+$/, "");
  if (!out.key) out.key = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/.exec(result.text)?.[0] ?? /(?:^|\s)#(\d+)\b/.exec(result.text)?.[1];
  return out;
}

const ticketValues = (d: TicketDoc): Record<string, string> => ({
  title: d.title, body: ticketMarkdown(d), severity: d.severity ?? "", priority: d.priority ?? "",
  page: d.page ?? "", marker: d.marker, runId: d.runId, findingId: d.findingId,
});

/** A sink over one open connection. The caller opens and closes it (see withMcpSink). */
export function mcpSink(name: string, conn: Pick<McpConnection, "call">, mapping: { create: McpCall; search?: McpCall }): TicketSink {
  return {
    system: `mcp:${name}`,
    label: `MCP server ${name}`,
    attachments: false,
    async find(doc) {
      if (!mapping.search) return null;
      const r = await conn.call(mapping.search.tool, fillTemplate(mapping.search.args, ticketValues(doc), `${name}.tickets.search.args`) as Record<string, unknown>);
      if (r.isError) throw new Error(`${mapping.search.tool} failed: ${r.text.slice(0, 300)}`);
      // A search hit only counts when the result really carries this bug's Tripwire ID.
      const blob = `${r.text}\n${JSON.stringify(r.structured ?? "")}`;
      if (!blob.includes(doc.marker)) return null;
      const t = extractTicket(r);
      return { key: t.key ?? doc.marker, url: t.url };
    },
    async create(doc) {
      const r = await conn.call(mapping.create.tool, fillTemplate(mapping.create.args, ticketValues(doc), `${name}.tickets.create.args`) as Record<string, unknown>);
      if (r.isError) throw new Error(`${mapping.create.tool} failed: ${r.text.slice(0, 300)}`);
      const t = extractTicket(r);
      return { key: t.key ?? doc.marker, url: t.url, notes: t.key ? [] : [`${mapping.create.tool} did not say the new ticket's key, so it is recorded as ${doc.marker}`] };
    },
  };
}

export function mcpServers(cfg: TripwireConfig, extra: Record<string, McpServerConfig> = {}): Record<string, McpServerConfig> {
  return { ...(cfg.mcp?.servers ?? {}), ...extra };
}

/** Opens the server, hands fn a sink, and always closes the server. */
export async function withMcpSink<T>(name: string, server: McpServerConfig, root: string, fn: (s: TicketSink) => Promise<T>): Promise<T> {
  if (!server.tickets?.create?.tool) throw new Error(`MCP server "${name}" has no tickets.create mapping (the tool that files a ticket, and its argument template).`);
  const conn = await McpConnection.open(name, server, { root });
  try { return await fn(mcpSink(name, conn, server.tickets)); } finally { await conn.close(); }
}

// ---------- run summaries ----------

/** A few plain lines about a finished run, for chat. */
export function runSummary(dir: string): { text: string; values: Record<string, string> } {
  const run = existsSync(join(dir, "run.json")) ? JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) : {};
  const ORDER = ["Critical", "High", "Medium", "Low"];
  const rank = (s?: string) => (ORDER.indexOf(s ?? "") + 5) % 5;
  const bugs = boardState(dir).filter((f) => f.type === "bug" && !f.duplicateOf).sort((a, b) => rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const sev = ORDER.map((s) => [s, bugs.filter((b) => b.severity === s).length] as const).filter(([, n]) => n);
  const top = bugs.filter((b) => b.severity === "Critical" || b.severity === "High").slice(0, 5);
  const runId = run.id ?? basename(dir);
  const lines = [
    `Tripwire QA: ${run.project ?? "a project"}, ${run.kind ?? "full"} run ${runId}, verdict ${run.verdict ?? "not given"}.`,
    bugs.length ? `${bugs.length} bug${bugs.length === 1 ? "" : "s"}: ${sev.map(([s, n]) => `${n} ${s}`).join(", ")}.` : "No confirmed bugs.",
    ...top.map((b) => `- ${b.id} ${b.severity}: ${b.title}`),
    `Report: tripwire-runs/${runId}/report.html`,
  ];
  const text = lines.join("\n");
  return { text, values: { summary: text, verdict: String(run.verdict ?? ""), runId, project: String(run.project ?? ""), bugCount: String(bugs.length), reportPath: `tripwire-runs/${runId}/report.html` } };
}

export async function notifyRun(dir: string, name: string, server: McpServerConfig, root: string) {
  if (!server.notify?.tool) throw new Error(`MCP server "${name}" has no notify mapping (the tool that posts a message, and its argument template).`);
  const { values, text } = runSummary(dir);
  const args = fillTemplate(server.notify.args, values, `${name}.notify.args`) as Record<string, unknown>;
  const conn = await McpConnection.open(name, server, { root });
  try {
    const r = await conn.call(server.notify.tool, args);
    if (r.isError) throw new Error(`${server.notify.tool} failed: ${r.text.slice(0, 300)}`);
    return { server: name, tool: server.notify.tool, text, result: r.text.slice(0, 500) };
  } finally { await conn.close(); }
}

/** After a run: posts the summary to every server with notify.onFinish. Never throws; each result says what happened. */
export async function notifyOnFinish(dir: string, cfg: TripwireConfig, root: string, extra: Record<string, McpServerConfig> = {}) {
  const results: { server: string; ok: boolean; message: string }[] = [];
  for (const [name, server] of Object.entries(mcpServers(cfg, extra))) {
    if (!server.notify?.onFinish) continue;
    try { const r = await notifyRun(dir, name, server, root); results.push({ server: name, ok: true, message: `posted with ${r.tool}` }); }
    catch (e) { results.push({ server: name, ok: false, message: (e as Error).message }); }
  }
  return results;
}

export interface SuggestedCall { tool: string; args: Record<string, unknown>; needs: string[] }
/**
 * Which of a server's tools look like "file a ticket", "find a ticket" and "post a message", with
 * argument templates prefilled from their input schemas. Tools already mapped in the config win.
 */
export function suggestMapping(tools: McpToolInfo[], server: McpServerConfig = {}): { create?: SuggestedCall; search?: SuggestedCall; notify?: SuggestedCall } {
  const pick = (re: RegExp, configured?: string) => tools.find((t) => t.name === configured) ?? tools.find((t) => re.test(t.name));
  const found = {
    create: pick(/(create|new|add|file|open).*(issue|ticket|bug|task|item)|(issue|ticket)s?[_-]?(create|new)/i, server.tickets?.create?.tool),
    search: pick(/(search|find|list|query).*(issue|ticket|bug|task)|(issue|ticket)s?[_-]?(search|find|list)/i, server.tickets?.search?.tool),
    notify: pick(/(post|send|chat).*(message|msg)|(message|msg)[_-]?(post|send)|notify/i, server.notify?.tool),
  };
  const out: { create?: SuggestedCall; search?: SuggestedCall; notify?: SuggestedCall } = {};
  for (const purpose of ["create", "search", "notify"] as const) {
    const t = found[purpose];
    if (t) out[purpose] = { tool: t.name, ...suggestArgs(t, purpose) };
  }
  return out;
}
