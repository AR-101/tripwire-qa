// Onboarding for the connector: add Tripwire to an AI tool's settings, then prove the connection
// works by doing what that tool will do: start the connector and ask it who it is.
// Adding never touches the other servers in the file, and a file that is not valid JSON is left alone.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connectorConfig, CONNECTOR_TOOLS } from "./server.ts";

export const CONNECT_CLIENTS = {
  claude: { name: "Claude Code", file: ".mcp.json", after: "Restart Claude Code in that folder. It asks once whether to allow the \"tripwire\" server from this project: say yes." },
  cursor: { name: "Cursor", file: join(".cursor", "mcp.json"), after: "Open that folder in Cursor, go to Settings, then MCP, and switch \"tripwire\" on if it is off." },
} as const;
export type ConnectClient = keyof typeof CONNECT_CLIENTS;

export interface ConnectionCheck {
  ok: boolean;
  /** Why it failed, in plain words. */
  reason?: string;
  project?: string;
  targets?: { url: string; env: string }[];
  tools?: string[];
  ms: number;
}

/** Starts the connector the way an AI tool would and asks for its status. Opens no browser and no site. */
export async function verifyConnector(root: string, cliEntry: string, timeoutMs = 30_000): Promise<ConnectionCheck> {
  const t0 = Date.now();
  const cfg = connectorConfig(root, cliEntry).mcpServers.tripwire;
  const client = new Client({ name: "tripwire-connect-check", version: "1.0.0" });
  let stderr = "";
  try {
    const transport = new StdioClientTransport({ command: process.execPath, args: cfg.args, env: { ...process.env, ...cfg.env } as Record<string, string>, stderr: "pipe" });
    transport.stderr?.on("data", (d) => { stderr += String(d); });
    await client.connect(transport, { timeout: timeoutMs });
    const tools = (await client.listTools(undefined, { timeout: timeoutMs })).tools.map((t) => t.name);
    const missing = CONNECTOR_TOOLS.filter((t) => !tools.includes(t));
    if (missing.length) return { ok: false, reason: `The connector started but is missing tools: ${missing.join(", ")}.`, tools, ms: Date.now() - t0 };
    const res = await client.callTool({ name: "tripwire_status", arguments: {} }, undefined, { timeout: timeoutMs });
    const body = (res.content as { text?: string }[])[0]?.text ?? "";
    if (res.isError) return { ok: false, reason: body || "The connector answered with an error.", tools, ms: Date.now() - t0 };
    const status = JSON.parse(body) as { project: string; targets: { url: string; env: string }[]; setUp?: boolean; folder?: string };
    // The connector starts in a folder with no config (a plugin needs that), but there is nothing to connect to yet.
    if (status.setUp === false) return { ok: false, reason: `No tripwire.config.ts in ${status.folder ?? root}. Run \`tripwire init\` there first.`, tools, ms: Date.now() - t0 };
    return { ok: true, project: status.project, targets: status.targets, tools, ms: Date.now() - t0 };
  } catch (e) {
    const hint = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).find((l) => /error|not found|cannot/i.test(l));
    return { ok: false, reason: (hint ?? (e as Error).message).split("\n")[0].slice(0, 300), ms: Date.now() - t0 };
  } finally {
    await client.close().catch(() => {});
  }
}

export interface InstallResult { file: string; change: "created" | "added" | "updated" | "already set"; client: ConnectClient }

/** Adds (or refreshes) the "tripwire" entry in the tool's MCP settings file inside projectDir. */
export function installConnector(o: { client: ConnectClient; projectDir: string; root: string; cliEntry: string }): InstallResult {
  const file = join(o.projectDir, CONNECT_CLIENTS[o.client].file);
  const entry = connectorConfig(o.root, o.cliEntry).mcpServers.tripwire;
  let doc: { mcpServers?: Record<string, unknown> } = {};
  const existed = existsSync(file);
  if (existed) {
    const raw = readFileSync(file, "utf8");
    try { doc = raw.trim() ? JSON.parse(raw) : {}; } catch { throw new Error(`${file} is not valid JSON, so it was left alone. Fix it, or add the "tripwire" entry by hand (tripwire mcp config prints it).`); }
    if (typeof doc !== "object" || doc === null || Array.isArray(doc)) throw new Error(`${file} does not hold a settings object, so it was left alone.`);
  }
  const before = doc.mcpServers?.tripwire;
  if (before && JSON.stringify(before) === JSON.stringify(entry)) return { file, change: "already set", client: o.client };
  doc.mcpServers = { ...(doc.mcpServers ?? {}), tripwire: entry };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  return { file, change: !existed ? "created" : before ? "updated" : "added", client: o.client };
}

/** Takes the "tripwire" entry out again. Other servers stay. */
export function removeConnector(o: { client: ConnectClient; projectDir: string }): { file: string; removed: boolean } {
  const file = join(o.projectDir, CONNECT_CLIENTS[o.client].file);
  if (!existsSync(file)) return { file, removed: false };
  const doc = JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> };
  if (!doc.mcpServers?.tripwire) return { file, removed: false };
  delete doc.mcpServers.tripwire;
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  return { file, removed: true };
}
