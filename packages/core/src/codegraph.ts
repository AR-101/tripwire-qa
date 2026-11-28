// CodeGraph (github.com/colbymchenry/codegraph, MIT) as an optional code map.
// Tripwire tests from the outside, so on its own it knows pages, not source files. CodeGraph keeps
// a local map of a project's code: which function calls which, and which page address runs which
// handler. When a project has that map, Tripwire uses it for two things:
//   - a pull request: which pages the changed files reach, so they are tested (pagesForChange)
//   - the fix prompt: which files serve the page a bug was found on (servingFiles)
// Tripwire never downloads CodeGraph and never makes a map: the person runs `codegraph init` in
// their project. Tripwire reads the map read-only through Node's own SQLite, and runs the
// `codegraph` command only to bring the map up to date, with usage reporting, update checks,
// the file watcher and prompt hooks switched off. Without it, everything works as before.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createRequire } from "node:module";
import { PASS_ENV } from "./engines.ts";

/** The version Tripwire was tested with. People install it themselves. */
export const CODEGRAPH_TESTED = "1.6.2";
const WIN = process.platform === "win32";
const NAMES = WIN ? ["codegraph.exe", "codegraph.cmd", "codegraph"] : ["codegraph"];
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Where the codegraph command is: TRIPWIRE_CODEGRAPH, then the PATH, then ~/.tripwire/tools/codegraph/<version>/. */
export function findCodegraph(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.TRIPWIRE_CODEGRAPH) return isFile(env.TRIPWIRE_CODEGRAPH) ? env.TRIPWIRE_CODEGRAPH : undefined;
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean)) for (const n of NAMES) if (isFile(join(dir, n))) return join(dir, n);
  const base = join(homedir(), ".tripwire", "tools", "codegraph");
  let versions: string[] = [];
  try { versions = readdirSync(base).filter((d) => /^v?\d/.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })); } catch { return undefined; }
  for (const v of versions) for (const n of NAMES) for (const p of [join(base, v, n), join(base, v, "bin", n)]) if (isFile(p)) return p;
  return undefined;
}

/** The environment codegraph runs in: no keys, no usage reporting, no update check, no watcher, no hooks. */
export function codegraphEnv(): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  // CODEGRAPH_NO_DOWNLOAD: its npm shim would otherwise fetch a missing bundle from GitHub on its own.
  Object.assign(env, { CODEGRAPH_TELEMETRY: "0", DO_NOT_TRACK: "1", CODEGRAPH_NO_UPDATE_CHECK: "1", CODEGRAPH_NO_DOWNLOAD: "1", CODEGRAPH_NO_WATCH: "1", CODEGRAPH_NO_PROMPT_HOOK: "1", NO_COLOR: "1", CI: "1" });
  return env as NodeJS.ProcessEnv;
}

// A .cmd shim (an npm install on Windows) needs cmd.exe. Only paths with no characters cmd.exe treats specially are passed.
const CMD_SAFE = /^[^"&|<>^%!\r\n]*$/;
function run(bin: string, args: string[], timeoutMs: number) {
  if (WIN && /\.cmd$/i.test(bin)) {
    if (![bin, ...args].every((a) => CMD_SAFE.test(a))) return { status: null, stdout: "", stderr: "", error: new Error("a path has a character cmd.exe treats specially") };
    return spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${[bin, ...args].map((a) => `"${a}"`).join(" ")}"`], { env: codegraphEnv(), encoding: "utf8", timeout: timeoutMs, windowsHide: true, windowsVerbatimArguments: true });
  }
  return spawnSync(bin, args, { env: codegraphEnv(), encoding: "utf8", timeout: timeoutMs, windowsHide: true });
}

export interface Codegraph { bin: string; version: string }
const found = new Map<string, Codegraph | null>();
/** Finds the codegraph command and its version. Undefined when it is not installed or does not start. */
export function codegraph(env: NodeJS.ProcessEnv = process.env): Codegraph | undefined {
  const bin = findCodegraph(env);
  if (!bin) return undefined;
  if (found.has(bin)) return found.get(bin) ?? undefined;
  const v = run(bin, ["version"], 30_000);
  const version = /\d+\.\d+\.\d+/.exec(`${v.stdout ?? ""} ${v.stderr ?? ""}`)?.[0];
  const cg = v.status === 0 && version ? { bin, version } : null;
  found.set(bin, cg);
  return cg ?? undefined;
}

/** The nearest .codegraph/codegraph.db at or above a folder: the map the person made with `codegraph init`. */
export function findCodeMap(start: string): { root: string; db: string } | undefined {
  let dir = resolve(start);
  for (;;) {
    const db = join(dir, ".codegraph", "codegraph.db");
    if (isFile(db)) return { root: dir, db };
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

/** Brings a project's map up to date with `codegraph sync`. Only reads the code and writes .codegraph/. */
export function refreshCodeMap(cg: Codegraph, root: string, timeoutMs = 120_000): { ok: boolean; why?: string } {
  const r = run(cg.bin, ["sync", root], timeoutMs);
  if (r.status === 0) return { ok: true };
  return { ok: false, why: r.error ? r.error.message : `codegraph sync exited ${r.status ?? "on a timeout"}: ${`${r.stderr ?? ""}`.trim().split("\n").pop()?.slice(0, 200) ?? ""}` };
}

// ---------- reading the map ----------

type Row = Record<string, string | number | null>;
interface Db { prepare(sql: string): { all(...p: unknown[]): Row[]; get(...p: unknown[]): Row | undefined }; close(): void }

/** node:sqlite, loaded only when a map is read, with its "experimental" notice kept off the screen. */
function openSqlite(file: string): Db {
  const emit = process.emitWarning;
  process.emitWarning = ((w: string | Error, ...rest: unknown[]) => { if (/SQLite/i.test(String(typeof w === "string" ? w : w.message))) return; return (emit as (...a: unknown[]) => void).call(process, w, ...rest); }) as typeof process.emitWarning;
  try {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (f: string, o: { readOnly: boolean }) => Db };
    return new DatabaseSync(file, { readOnly: true });
  } finally { process.emitWarning = emit; }
}

export interface MapNode { id: string; kind: string; name: string; file: string; line: number; endLine: number }
export interface Route { id: string; method?: string; path: string; name: string; file: string; line: number }

/** A route node's name is "GET /x" for endpoints and the page path for pages. */
export function parseRoute(name: string): { method?: string; path: string } | undefined {
  const m = /^([A-Z]+)\s+(\S.*)$/.exec(name.trim());
  const [method, raw] = m ? [m[1] === "ANY" || m[1] === "ROUTE" ? undefined : m[1], m[2]] : [undefined, name.trim()];
  if (!raw) return undefined;
  const path = raw.startsWith("/") || raw.startsWith("^") ? raw : `/${raw}`;
  return { method, path };
}

/** A regular expression for a route pattern: `:id`, `[id]`, `[...rest]`, `{id}`, `<int:id>`, `*`, route groups and Django `re_path`. */
export function routeRegex(pattern: string): RegExp | undefined {
  let p = pattern.trim();
  try {
    if (p.startsWith("^")) {
      const body = p.replace(/^\^\/?/, "").replace(/\$$/, "").replace(/\(\?P</g, "(?<");
      return new RegExp(`^/${body}/?$`);
    }
    p = p.split("?")[0].replace(/\/\([^/)]+\)(?=\/|$)/g, "");
    const parts = p.split("/").filter(Boolean).map((seg) => {
      if (/^\[\[\.\.\.[^\]]+\]\]$/.test(seg)) return "(?:/.*)?";
      if (/^\[\.\.\.[^\]]+\]$/.test(seg) || seg === "*" || seg === "**" || /^:[^/]+\*$/.test(seg)) return "/.+";
      const esc = seg.replace(/\[[^\]]+\]|:[A-Za-z_][\w]*\??|\{[^}]+\}|<[^>]+>|\*/g, "\u0000").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\u0000/g, "[^/]+");
      return `/${esc}`;
    });
    return new RegExp(`^${parts.join("") || "/"}/?$`);
  } catch { return undefined; }
}

export interface Reached { route: Route; via: string[]; from: string }
export interface ChangeReach {
  /** Pages and endpoints the changed files reach, nearest first. */
  routes: Reached[];
  /** Changed files the map has, and changed code files it does not have. */
  mapped: string[]; notInMap: string[];
  symbols: number;
  truncated: boolean;
}

// Not "navigates": a page that links to a changed page is not changed itself.
const REACH_EDGES = ["calls", "references", "extends", "implements", "instantiates", "overrides", "decorates", "contains", "type_of", "returns"];
const SKIP_START = new Set(["file", "import", "export", "parameter", "module", "namespace"]);
const MAX_VISITED = 20_000;

export class CodeMap {
  private db: Db;
  readonly root: string;
  readonly file: string;
  private routeList?: Route[];
  private perFile?: Map<string, number>;
  constructor(found: { root: string; db: string }) {
    this.root = found.root; this.file = found.db;
    this.db = openSqlite(found.db);
    const cols = (t: string) => new Set(this.db.prepare(`PRAGMA table_info(${t})`).all().map((r) => String(r.name)));
    const nodes = cols("nodes"), edges = cols("edges");
    const need = { nodes: ["id", "kind", "name", "file_path", "start_line", "end_line"], edges: ["source", "target", "kind"] };
    const missing = [...need.nodes.filter((c) => !nodes.has(c)).map((c) => `nodes.${c}`), ...need.edges.filter((c) => !edges.has(c)).map((c) => `edges.${c}`)];
    if (missing.length) { this.db.close(); throw new Error(`this CodeGraph map is in a layout Tripwire does not know (missing ${missing.join(", ")}). Tripwire was tested with CodeGraph ${CODEGRAPH_TESTED}.`); }
  }
  close() { this.db.close(); }

  /** A path the way the map stores it: relative to the map's folder, with forward slashes. */
  rel(p: string): string | undefined {
    const r = relative(this.root, isAbsolute(p) ? p : resolve(this.root, p)).replaceAll("\\", "/");
    return r.startsWith("../") || r === ".." || isAbsolute(r) ? undefined : r;
  }

  private node(r: Row): MapNode {
    return { id: String(r.id), kind: String(r.kind), name: String(r.name), file: String(r.file_path), line: Number(r.start_line), endLine: Number(r.end_line) };
  }

  routes(): Route[] {
    if (!this.routeList) {
      this.routeList = this.db.prepare("SELECT id, name, file_path, start_line FROM nodes WHERE kind = 'route'").all().flatMap((r) => {
        const p = parseRoute(String(r.name));
        return p ? [{ id: String(r.id), ...p, name: String(r.name), file: String(r.file_path), line: Number(r.start_line) }] : [];
      });
    }
    return this.routeList;
  }

  /** How many routes each file defines. A file with one route is a page file (Next.js, SvelteKit, Nuxt). */
  private routeFiles(): Map<string, number> {
    if (!this.perFile) {
      this.perFile = new Map();
      for (const r of this.routes()) this.perFile.set(r.file, (this.perFile.get(r.file) ?? 0) + 1);
    }
    return this.perFile;
  }

  /**
   * CodeGraph links a page route to its handler by name, and every Next.js page is called `Page`, so a
   * route can point at another page's `Page`. A link from a route into a file that is some other
   * route's own file is that mix-up, and is not followed.
   */
  private wrongPage(route: Route, targetFile: string | undefined): boolean {
    return !!targetFile && targetFile !== route.file && this.routeFiles().has(targetFile);
  }

  /**
   * Which pages and endpoints changed files reach, following callers back to the routes that use them.
   * With line ranges, only the smallest symbols that touch a changed line start the search (a changed
   * method, not its whole class). A file whose changed lines touch no symbol counts as changed whole.
   */
  reach(files: (string | { path: string; lines?: [number, number][] })[], depth = 8): ChangeReach {
    const routeIds = new Map(this.routes().map((r) => [r.id, r]));
    const mapped: string[] = [], notInMap: string[] = [];
    const parent = new Map<string, string | null>();
    const names = new Map<string, MapNode>();
    let frontier: string[] = [];
    const inFile = this.db.prepare("SELECT id, kind, name, file_path, start_line, end_line FROM nodes WHERE file_path = ?");
    for (const item of files) {
      const f = typeof item === "string" ? item : item.path;
      const ranges = typeof item === "string" ? undefined : item.lines;
      const rel = this.rel(f);
      const rows = rel ? inFile.all(rel).map((r) => this.node(r)) : [];
      if (!rows.length) { notInMap.push(f); continue; }
      mapped.push(f);
      let start = rows.filter((n) => !SKIP_START.has(n.kind) || routeIds.has(n.id));
      if (ranges?.length) {
        const touched = start.filter((n) => ranges.some(([a, b]) => n.line <= b && a <= n.endLine));
        const inner = touched.filter((n) => !touched.some((m) => m !== n && n.line <= m.line && m.endLine <= n.endLine && (m.endLine - m.line) < (n.endLine - n.line)));
        if (inner.length) start = inner;
      }
      for (const n of start) {
        if (SKIP_START.has(n.kind) && !routeIds.has(n.id)) continue;
        if (!parent.has(n.id)) { parent.set(n.id, null); names.set(n.id, n); frontier.push(n.id); }
      }
    }
    const symbols = frontier.length;
    let truncated = false;
    const kinds = REACH_EDGES.map((k) => `'${k}'`).join(",");
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (let i = 0; i < frontier.length; i += 400) {
        const chunk = frontier.slice(i, i + 400);
        const rows = this.db.prepare(`SELECT e.source AS src, e.target AS tgt, n.id, n.kind, n.name, n.file_path, n.start_line, n.end_line FROM edges e JOIN nodes n ON n.id = e.source WHERE e.kind IN (${kinds}) AND e.target IN (${chunk.map(() => "?").join(",")})`).all(...chunk);
        for (const r of rows) {
          const id = String(r.src);
          if (parent.has(id)) continue;
          const n = this.node(r);
          if (n.kind === "file") continue; // a file "contains" everything in it: climbing it would reach the whole project
          const route = routeIds.get(id);
          if (route && this.wrongPage(route, names.get(String(r.tgt))?.file)) continue;
          parent.set(id, String(r.tgt)); names.set(id, n);
          if (!route) next.push(id); // a route is an end point: what uses a page is not served by it
          if (parent.size > MAX_VISITED) { truncated = true; break; }
        }
        if (truncated) break;
      }
      if (truncated) break;
      frontier = next;
    }
    // A page file's route is reached when anything in that file is, whatever its handler link says.
    const perFile = this.routeFiles();
    for (const [id, r] of routeIds) {
      if (parent.has(id) || perFile.get(r.file) !== 1) continue;
      const near = [...names.values()].filter((n) => n.file === r.file && n.id !== id).sort((a, b) => depthOf(a.id) - depthOf(b.id))[0];
      if (near) { parent.set(id, near.id); names.set(id, { id, kind: "route", name: r.name, file: r.file, line: r.line, endLine: r.line }); }
    }
    function depthOf(id: string): number { let d = 0; for (let c = parent.get(id); c; c = parent.get(c)) d++; return d; }
    const routes: Reached[] = [];
    for (const [id, r] of routeIds) {
      if (!parent.has(id)) continue;
      const via: string[] = [];
      let cur = parent.get(id) ?? null, from = names.get(id)?.file ?? r.file;
      while (cur) { const n = names.get(cur); if (n) { via.push(n.name); from = n.file; } cur = parent.get(cur) ?? null; }
      routes.push({ route: r, via, from });
    }
    routes.sort((a, b) => a.via.length - b.via.length || a.route.path.localeCompare(b.route.path));
    return { routes, mapped, notInMap, symbols, truncated };
  }

  /** The routes that answer a page address, and the code each one hands the request to. */
  serving(address: string, method?: string): { route: Route; handlers: MapNode[] }[] {
    let path = address.trim();
    try { path = new URL(path).pathname; } catch { path = path.split(/[?#]/)[0]; }
    if (!path.startsWith("/")) path = `/${path}`;
    path = path.replace(/\/{2,}/g, "/");
    let hits = this.routes().filter((r) => (!method || !r.method || r.method === method.toUpperCase()) && routeRegex(r.path)?.test(path));
    // An exact pattern beats one with parameters, and pages beat endpoints for a page address.
    hits.sort((a, b) => Number(/[[:{<*^]/.test(a.path)) - Number(/[[:{<*^]/.test(b.path)) || Number(!!a.method && a.method !== "GET") - Number(!!b.method && b.method !== "GET"));
    const dynamic = (r: Route) => /[[:{<*^]/.test(r.path);
    if (hits.some((r) => !dynamic(r))) hits = hits.filter((r) => !dynamic(r));
    const handlers = this.db.prepare("SELECT n.id, n.kind, n.name, n.file_path, n.start_line, n.end_line FROM edges e JOIN nodes n ON n.id = e.target WHERE e.source = ? AND e.kind IN ('references', 'calls', 'contains')");
    return hits.slice(0, 3).map((route) => ({ route, handlers: handlers.all(route.id).map((r) => this.node(r)).filter((n) => n.kind !== "file" && n.kind !== "parameter" && !this.wrongPage(route, n.file)).slice(0, 4) }));
  }

  /** When the map was last brought up to date, from its files table. */
  updatedAt(): Date | undefined {
    try { const r = this.db.prepare("SELECT MAX(indexed_at) AS t FROM files").get(); const t = Number(r?.t); return t ? new Date(t) : undefined; } catch { return undefined; }
  }
}

/** Opens the map for a folder, or says why there is none. Never throws. */
export function openCodeMap(start: string): { map?: CodeMap; why?: string } {
  const found = findCodeMap(start);
  if (!found) return { why: "no CodeGraph map in this project (run `codegraph init` there to make one)" };
  try { return { map: new CodeMap(found) }; } catch (e) { return { why: `CodeGraph map at ${found.db} could not be read: ${(e as Error).message}` }; }
}

// ---------- what a pull request reaches ----------

/** What the code map says about a change, saved with the change summary. */
export interface CodeMapReport {
  engine: string;
  map: string;
  refreshed: boolean;
  routes: { method?: string; path: string; file: string; line: number; via: string[]; from: string }[];
  mapped: number;
  notInMap: string[];
  symbols: number;
  truncated: boolean;
  notes: string[];
}

/** Pages and endpoints a change reaches, when the repository has a CodeGraph map. Undefined when it has none. */
export function pagesForChange(repo: string, files: string[], o: { refresh?: boolean; lines?: Map<string, [number, number][]> } = {}): CodeMapReport | undefined {
  const found = findCodeMap(repo);
  if (!found || !files.length) return undefined;
  const notes: string[] = [];
  const cg = o.refresh === false ? undefined : codegraph();
  let refreshed = false;
  if (cg) {
    const r = refreshCodeMap(cg, found.root);
    refreshed = r.ok;
    if (!r.ok) notes.push(`The map could not be brought up to date (${r.why}), so it may miss the newest code.`);
  } else if (o.refresh !== false) notes.push("The codegraph command is not installed, so the map was read as it was last saved and may miss the newest code.");
  const { map, why } = openCodeMap(found.root);
  if (!map) return { engine: cg ? `CodeGraph ${cg.version}` : "CodeGraph", map: found.db, refreshed, routes: [], mapped: 0, notInMap: files, symbols: 0, truncated: false, notes: [...notes, why ?? "the map could not be read"] };
  try {
    const abs = files.map((f) => ({ path: resolve(repo, f), lines: o.lines?.get(f.replaceAll("\\", "/")) }));
    const r = map.reach(abs);
    const back = (p: string) => relative(repo, resolve(map.root, p)).replaceAll("\\", "/");
    if (r.truncated) notes.push("The change reaches a very large part of the code, so the list of pages was cut short.");
    if (!refreshed) { const at = map.updatedAt(); if (at) notes.push(`Map last updated ${at.toISOString().slice(0, 16).replace("T", " ")}.`); }
    return {
      engine: cg ? `CodeGraph ${cg.version}` : "CodeGraph", map: relative(repo, found.db).replaceAll("\\", "/") || found.db, refreshed,
      routes: r.routes.map((x) => ({ method: x.route.method, path: x.route.path, file: back(x.route.file), line: x.route.line, via: x.via, from: back(x.from) })),
      mapped: r.mapped.length, notInMap: r.notInMap.map((f) => relative(repo, f).replaceAll("\\", "/")), symbols: r.symbols, truncated: r.truncated, notes,
    };
  } finally { map.close(); }
}

/** A route as people read it: "GET /api/cart" for an endpoint, "/checkout" for a page. */
export const routeLabel = (r: { method?: string; path: string }) => (r.method && r.method !== "GET" ? `${r.method} ${r.path}` : r.method === "GET" && /^\/api(\/|$)/.test(r.path) ? `GET ${r.path}` : r.path);
/** Endpoints go to the API agent, pages to the browser agents. */
export const isEndpoint = (r: { method?: string; path: string }) => (!!r.method && r.method !== "GET") || /^\/api(\/|$)/.test(r.path);

export const codegraphInstallHint = () => `Install CodeGraph ${CODEGRAPH_TESTED} or newer (npm i -g @colbymchenry/codegraph@${CODEGRAPH_TESTED}, or see https://github.com/colbymchenry/codegraph), then run \`codegraph init\` in your project to make its map. Tripwire only reads the map.`;

export const hasCodeMapAt = (dir: string) => existsSync(join(dir, ".codegraph", "codegraph.db"));
