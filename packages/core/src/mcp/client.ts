// The MCP client (official TypeScript SDK). Two uses, kept apart:
// - trackers and chat (Jira, Linear, GitHub, Slack...): tickets and run summaries only. These servers
//   are never handed to testing agents; testing always uses Tripwire's own tools (spec 16).
// - REA, for the Recon agent in App mode (tools/rea.ts), through a curated, allowlist-checked set of tools.
// Secrets stay in .env: an env or header value written "env:NAME" is read from the environment.
// Stdio servers get only the SDK's safe default environment (PATH and the like) plus the keys declared.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/** One MCP server, from tripwire.config.ts (mcp.servers) or Settings. */
export interface McpServerConfig {
  /** stdio: the command to start, e.g. "npx" or "node" */
  command?: string;
  args?: string[];
  /** Extra environment for a stdio server. "env:NAME" reads NAME from Tripwire's own environment. */
  env?: Record<string, string>;
  cwd?: string;
  /** Streamable HTTP: the server's URL. https, except on this computer. */
  url?: string;
  /** Headers for HTTP, e.g. { Authorization: "env:LINEAR_TOKEN" } */
  headers?: Record<string, string>;
  /** How to file a ticket and find one again (see tickets/mcp-sink.ts). */
  tickets?: McpTicketMapping;
  /** How to post a run summary. */
  notify?: McpCall & { onFinish?: boolean };
  /** Seconds to wait for the server to start and for each call. Default 30. */
  timeoutSec?: number;
}
export interface McpCall { tool: string; args: Record<string, unknown> }
export interface McpTicketMapping { create: McpCall; search?: McpCall }

export interface McpToolInfo { name: string; description: string; inputSchema: Record<string, any> }
export interface McpCallResult { isError: boolean; text: string; structured?: unknown; raw: unknown }

const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/i;

export class McpError extends Error {
  readonly server: string;
  constructor(server: string, message: string) { super(`MCP server "${server}": ${message}`); this.server = server; }
}

/** "env:NAME" → process.env.NAME (an error when it is not set, never the value in a message). */
export function resolveSecretRefs(server: string, values: Record<string, string> | undefined, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values ?? {})) {
    const m = /^env:([A-Za-z_][A-Za-z0-9_]*)$/.exec(String(v).trim());
    if (!m) { out[k] = String(v); continue; }
    const got = env[m[1]];
    if (got === undefined || got === "") throw new McpError(server, `${k} reads ${m[1]} from the environment, and it is not set. Add it to .env.`);
    out[k] = got;
  }
  return out;
}

/** What starting this server would run, for the dashboard to show before saving (no secret values). */
export function describeServer(cfg: McpServerConfig): string {
  if (cfg.url) return `HTTP ${cfg.url}${cfg.headers && Object.keys(cfg.headers).length ? ` (headers: ${Object.keys(cfg.headers).join(", ")})` : ""}`;
  const quote = (s: string) => (/[\s"]/.test(s) ? JSON.stringify(s) : s);
  return [cfg.command ?? "(no command)", ...(cfg.args ?? []).map(quote)].join(" ") + (cfg.env && Object.keys(cfg.env).length ? `  (env: ${Object.keys(cfg.env).join(", ")})` : "");
}

export function checkServerConfig(name: string, cfg: McpServerConfig): string | null {
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(name)) return "a server name is letters, digits, - and _ (up to 40)";
  if (!!cfg.url === !!cfg.command) return "give either a command (stdio) or a url (HTTP), not both";
  if (cfg.url) {
    let u: URL;
    try { u = new URL(cfg.url); } catch { return `url "${cfg.url}" is not a URL`; }
    if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL.test(u.hostname))) return "url must be https (http only on this computer), so tokens never travel in the clear";
  }
  if (cfg.args && (!Array.isArray(cfg.args) || cfg.args.some((a) => typeof a !== "string"))) return "args is a list of strings";
  return null;
}

/** Text of a tool result: the text parts joined, plus resource text. */
export function resultText(r: any): string {
  return (Array.isArray(r?.content) ? r.content : []).map((c: any) => (c?.type === "text" ? c.text : c?.type === "resource" ? c.resource?.text ?? "" : "")).filter(Boolean).join("\n");
}

export class McpConnection {
  readonly name: string;
  private readonly client: Client;
  private readonly transport: StdioClientTransport | StreamableHTTPClientTransport;
  private readonly timeoutMs: number;
  private stderrTail = "";
  private closed = false;

  private constructor(name: string, client: Client, transport: StdioClientTransport | StreamableHTTPClientTransport, timeoutMs: number) {
    this.name = name; this.client = client; this.transport = transport; this.timeoutMs = timeoutMs;
  }

  static async open(name: string, cfg: McpServerConfig, o: { root?: string; env?: NodeJS.ProcessEnv } = {}): Promise<McpConnection> {
    const problem = checkServerConfig(name, cfg);
    if (problem) throw new McpError(name, problem);
    const timeoutMs = Math.max(1, cfg.timeoutSec ?? 30) * 1000;
    const client = new Client({ name: "tripwire-qa", version: "0.1.0" });
    let transport: StdioClientTransport | StreamableHTTPClientTransport;
    if (cfg.url) {
      transport = new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: resolveSecretRefs(name, cfg.headers, o.env), redirect: "error" } });
    } else {
      transport = new StdioClientTransport({
        command: cfg.command!, args: cfg.args ?? [], cwd: cfg.cwd ?? o.root, stderr: "pipe",
        env: { ...getDefaultEnvironment(), ...resolveSecretRefs(name, cfg.env, o.env) },
      });
    }
    const conn = new McpConnection(name, client, transport, timeoutMs);
    if (transport instanceof StdioClientTransport) {
      transport.stderr?.on("data", (d: Buffer) => { conn.stderrTail = (conn.stderrTail + d.toString("utf8")).slice(-2000); });
    }
    try {
      await client.connect(transport, { timeout: timeoutMs });
    } catch (e) {
      await conn.close();
      const tail = conn.stderrTail.trim().split("\n").slice(-3).join(" | ");
      throw new McpError(name, `could not start or connect (${(e as Error).message})${tail ? `. It said: ${tail.slice(0, 400)}` : ""}`);
    }
    return conn;
  }

  async tools(): Promise<McpToolInfo[]> {
    const out: McpToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const r = await this.client.listTools(cursor ? { cursor } : undefined, { timeout: this.timeoutMs });
      for (const t of r.tools) out.push({ name: t.name, description: t.description ?? "", inputSchema: (t.inputSchema ?? { type: "object" }) as Record<string, any> });
      cursor = r.nextCursor;
    } while (cursor);
    return out;
  }

  async call(tool: string, args: Record<string, unknown>, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<McpCallResult> {
    const r: any = await this.client.callTool({ name: tool, arguments: args }, undefined, { timeout: o.timeoutMs ?? this.timeoutMs, signal: o.signal });
    return { isError: !!r?.isError, text: resultText(r), structured: r?.structuredContent, raw: r };
  }

  /** Stderr the server printed lately (for error messages). */
  get stderr() { return this.stderrTail; }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try { await this.client.close(); } catch { /* already gone */ }
    try { await this.transport.close(); } catch { /* already gone */ }
  }
}

/** Opens a server, runs fn, and always closes it. */
export async function withMcp<T>(name: string, cfg: McpServerConfig, fn: (c: McpConnection) => Promise<T>, o: { root?: string; env?: NodeJS.ProcessEnv } = {}): Promise<T> {
  const c = await McpConnection.open(name, cfg, o);
  try { return await fn(c); } finally { await c.close(); }
}
