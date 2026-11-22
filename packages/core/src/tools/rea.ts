// REA (github.com/morluto/rea, npm rea-agents, MIT) for the Recon agent in App mode (spec 10).
// Tripwire depends on the official package through npx and never vendors REA code.
//
// REA's website tools attach to a browser over the Chrome DevTools Protocol. Recon drives its own
// guarded Chromium as usual (browser.open, every request checked against the allowlist), and these
// tools let REA passively read the page it has open: DOM, scripts, resources, links, storage keys,
// and a static read of the JavaScript bundle for routes and endpoint candidates.
// Rules, all in code:
// - Recon only (team.ts adds these tools to no other agent type), and only on Chromium.
// - The page must be on the allowlist, and REA is told to stay on allowlisted origins.
// - The DevTools port is picked free per session and checked to hold this session's own page,
//   so REA never looks into another browser on the machine.
// - Only passive tools are exposed. REA's scenario runner, binary, APK and device tools are not.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { z } from "zod";
import { McpConnection, type McpCallResult, type McpServerConfig } from "../mcp/client.ts";
import type { TripwireConfig } from "../config.ts";
import { defineTool, type ToolContext } from "./registry.ts";

export const REA_PACKAGE = "rea-agents@6.8.0";

/** The same server Claude Code mode starts (scripts/mcp/rea.mjs): the pinned copy in node_modules, or npx when Tripwire runs without it. */
export const reaServer = (root = process.cwd()): McpServerConfig => {
  // REA 6.8 accepts "full" or "off"; "off" leaves output schemas out of tools/list (smaller, same results).
  const env = { REA_MCP_OUTPUT_SCHEMA_PROFILE: process.env.REA_MCP_OUTPUT_SCHEMA_PROFILE ?? "off" };
  for (const from of [join(root, "package.json"), import.meta.url]) {
    try {
      const bin = join(dirname(createRequire(from).resolve("rea-agents/package.json")), "scripts", "rea.mjs");
      return { command: process.execPath, args: [bin, "mcp"], env, timeoutSec: 120 };
    } catch { /* try the next place */ }
  }
  return { command: "npx", args: ["-y", REA_PACKAGE, "mcp"], env, timeoutSec: 120 };
};

/** REA is on unless tripwire.config.ts says `rea: false` or TRIPWIRE_REA=0. */
export const reaEnabled = (cfg: TripwireConfig) => cfg.rea !== false && process.env.TRIPWIRE_REA !== "0";

export interface ReaClient { call(tool: string, args: Record<string, unknown>): Promise<McpCallResult> }

const shared = new Map<string, Promise<McpConnection>>();

/** One REA server per run, started on first use and closed by closeRea or Stop. Tests pass ctx.rea. */
async function reaFor(ctx: ToolContext): Promise<ReaClient> {
  if (ctx.rea) return ctx.rea;
  let p = shared.get(ctx.runDir);
  if (!p) {
    p = McpConnection.open("rea", reaServer(ctx.root), { root: ctx.root });
    shared.set(ctx.runDir, p);
    p.then((c) => { ctx.kill.register(() => closeRea(ctx.runDir)); return c; }).catch(() => shared.delete(ctx.runDir));
  }
  try { return await p; } catch (e) {
    throw new Error(`REA unavailable (${(e as Error).message.slice(0, 300)}). Carry on with the browser and crawl.sitemap, and say "REA unavailable" in your output.`);
  }
}

export async function closeRea(runDir: string) {
  const p = shared.get(runDir);
  shared.delete(runDir);
  if (p) await p.then((c) => c.close()).catch(() => {});
}

/** The page REA may look at: this session's own, on Chromium, on the allowlist. */
async function ownPage(ctx: ToolContext) {
  const b = ctx.browser;
  if (!b?.page) throw new Error("No page is open. Open the target with browser.open first, then call this.");
  if (b.name !== "chromium" || !b.devtoolsPort) throw new Error("REA reads Recon's Chromium session. Open the page with browser.open (chromium) first.");
  const url = b.page.url();
  ctx.guard.url(url);
  const cdp = await b.page.context().newCDPSession(b.page);
  let targetId: string;
  try { targetId = (await cdp.send("Target.getTargetInfo")).targetInfo.targetId; } finally { await cdp.detach().catch(() => {}); }
  const endpoint = `http://127.0.0.1:${b.devtoolsPort}`;
  // The port must hold this very page. If another program took the port, REA would read its pages instead.
  const list = await fetch(`${endpoint}/json/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null) as { id?: string }[] | null;
  if (!Array.isArray(list) || !list.some((t) => t.id === targetId)) throw new Error("The DevTools port does not hold this session's page, so REA was not called. Reopen the page with browser.open and try again.");
  const origins = new Set([new URL(url).origin]);
  for (const t of ctx.cfg.targets) if (!t.url.includes("*")) origins.add(new URL(t.url).origin);
  return { url, targetId, endpoint, origins: [...origins] };
}

let saved = 0;
/** Keeps REA's full evidence in the run (evidence/rea/...), and returns its run-relative path. */
function keep(ctx: ToolContext, op: string, text: string) {
  const dir = join(ctx.runDir, "evidence", "rea");
  mkdirSync(dir, { recursive: true });
  const name = `${ctx.agentId}-${op}-${Date.now()}-${++saved}.json`;
  writeFileSync(join(dir, name), text);
  return `evidence/rea/${name}`;
}

function parse(r: McpCallResult, op: string): any {
  let data: any;
  try { data = JSON.parse(r.text); } catch { data = undefined; }
  if (r.isError || data?.error) {
    const e = data?.error;
    throw new Error(`REA ${op} failed: ${e?.message ?? r.text.slice(0, 400)}${e?.remediation?.action ? ` (${e.remediation.action})` : ""}`);
  }
  if (!data) throw new Error(`REA ${op} sent something that is not JSON: ${r.text.slice(0, 200)}`);
  return data;
}

const host = (u: string) => { try { return new URL(u).origin; } catch { return u; } };

/** The parts of REA's page inspection Recon needs to map the app, small enough for a cheap model. */
export function summarizeInspection(data: any, evidence: string) {
  const n = data?.normalized_result ?? {};
  const links = [...new Set<string>((n.metadata?.dom_urls ?? []).map((d: any) => String(d.url)).filter(Boolean))];
  return {
    evidence,
    page: { url: n.target?.url, title: n.target?.title },
    completeness: n.completeness?.status,
    domNodes: n.dom?.total_nodes,
    frames: (n.frames ?? []).map((f: any) => f.url),
    scripts: (n.scripts?.items ?? []).slice(0, 25).map((s: any) => s.url ?? `(inline ${s.script_key?.slice(0, 12) ?? ""})`),
    resources: (n.resources ?? []).slice(0, 30).map((r: any) => `${r.type ?? "?"} ${r.url}${r.content_size ? ` (${r.content_size} B)` : ""}`),
    links: links.slice(0, 60),
    network: (n.network?.requests ?? []).slice(0, 30).map((q: any) => `${q.method ?? "GET"} ${q.url ?? ""} ${q.status ?? q.response?.status ?? ""}`.trim()),
    websockets: (n.network?.websocket_connections ?? []).length,
    consoleEvents: (n.console?.events ?? []).length,
    workers: (n.workers ?? []).map((w: any) => `${w.type ?? "worker"} ${w.url ?? ""}`.trim()),
    storage: n.storage ? { localStorageKeys: n.storage.local_storage_keys ?? [], sessionStorageKeys: n.storage.session_storage_keys ?? [], indexedDb: n.storage.indexed_db_names ?? [], cookiesAndValuesRedacted: true } : undefined,
    otherOrigins: [...new Set(links.map(host))].filter((o) => o !== host(n.target?.url ?? "")),
    limitations: (n.limitations ?? []).slice(0, 3),
  };
}

function compactView(data: any, evidence: string) {
  const n = data?.normalized_result ?? {};
  const { limitations, parent_digest, view_digest, parent_evidence_id, ...rest } = n;
  void parent_digest; void view_digest; void parent_evidence_id;
  const text = JSON.stringify(rest);
  return { evidence, view: data?.parameters?.view, result: text.length > 7000 ? `${text.slice(0, 7000)}…(full result in ${evidence})` : rest, limitations: (limitations ?? []).slice(0, 2) };
}

export const reaTools = [
  defineTool({
    name: "rea.inspect_page",
    description: "REA reads the page your browser has open, without clicking or running anything: DOM size, scripts, resources, links, network seen while watching, workers and storage key names (values redacted). Use it on each main page to map the app. Open the page with browser.open first. Full evidence is saved in the run.",
    schema: z.object({
      watchMs: z.number().int().min(0).max(10_000).optional().describe("How long to watch network and console after attaching (default 1500 ms)."),
      accessibilityText: z.boolean().optional().describe("Include accessible names and labels (default false)."),
      consoleText: z.boolean().optional(),
      apiShapes: z.boolean().optional().describe("Include the shapes (not values) of JSON responses seen while watching."),
    }),
    async run(input, ctx) {
      ctx.kill.check();
      const p = await ownPage(ctx);
      const rea = await reaFor(ctx);
      const r = await rea.call("inspect_web_page", {
        cdp_endpoint: p.endpoint, target_id: p.targetId, allowed_origins: p.origins, observation_ms: input.watchMs ?? 1500,
        include_accessibility_text: !!input.accessibilityText, include_console_text: !!input.consoleText, include_json_body_shapes: !!input.apiShapes,
        include_storage_keys: true, include_storage_fingerprints: false, include_script_sources: false, include_websocket_shapes: false,
      });
      const data = parse(r, "inspect_web_page");
      return summarizeInspection(data, keep(ctx, "inspect", r.text));
    },
  }),
  defineTool({
    name: "rea.analyze_bundle",
    description: "REA reads the JavaScript the open page loaded (parsed, never run) and lists route and API endpoint candidates. Candidates are not proof a route works: check them with the browser or api.request. view: summary (counts), routes, occurrences, sources or unknowns.",
    schema: z.object({
      view: z.enum(["summary", "routes", "occurrences", "sources", "unknowns"]).default("routes"),
      sourceMaps: z.boolean().optional().describe("Also fetch source maps from the allowed origins (default false)."),
    }),
    async run(input, ctx) {
      ctx.kill.check();
      const p = await ownPage(ctx);
      const rea = await reaFor(ctx);
      const r = await rea.call("analyze_web_bundle", {
        cdp_endpoint: p.endpoint, target_id: p.targetId, allowed_origins: p.origins, fetch_source_maps: !!input.sourceMaps,
        detail: "summary", view: { kind: "javascript-routes", collection: input.view },
      });
      const data = parse(r, "analyze_web_bundle");
      return compactView(data, keep(ctx, `bundle-${input.view}`, r.text));
    },
  }),
];
