// tripwire: the command line for App mode, Claude Code mode (Mode A) and CI.
// Every command declares its options (args.ts), so a typo is an error with a suggestion,
// never a run that quietly ignored what was asked.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { findRoot, loadConfig, checkUrl } from "./config.ts";
import { newRun, currentRun, postFinding, boardState, collect } from "./run.ts";
import { a11y, http, crawl, layout, lang } from "./tools.ts";
import { parseArgs, numberOpt, choiceOpt, nearest, UsageError, type ArgSpec, type Parsed } from "./args.ts";
import { OVERVIEW, COMMAND_HELP, COMMANDS } from "./help.ts";
import { doctor, ensureModels, printChecks } from "./doctor.ts";

const VERSION = (() => {
  try { return String(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version); } catch { return "unknown"; }
})();

/** `tripwire engines test [runId]`: runs a run's exported REST Assured tests against the allowed target. */
async function apiTests(core: typeof import("@tripwire/core"), p: ReturnType<typeof parseArgs>) {
  const root = core.findRoot();
  const cfg = await core.loadConfig(root);
  const dir = runFolder(root, p.pos[1]);
  const base = cfg.targets[0].url;
  if (new core.Guard(cfg).url(base) === "production") throw new Error("Exported API tests never run against a production target: they can send writes. Point the config at staging or a preview.");
  // Only the names you pass with --env reach the tests. Nothing else from your shell or .env does.
  const env: Record<string, string> = {};
  for (const n of p.list.env ?? []) { const v = process.env[n]; if (v === undefined) throw new UsageError(`--env ${n}: ${n} is not set in this shell.`); env[n] = v; }
  say(`running the exported API tests for ${rel(root, dir)} against ${base}...`);
  const java = join(dir, "exports", "rest-assured"), node = join(dir, "exports", "vitest");
  const runs = [
    ...(existsSync(join(node, "package.json")) ? [await core.runVitest({ projectDir: node, baseUri: base, env })] : []),
    ...(existsSync(join(java, "pom.xml")) ? [await core.runRestAssured({ projectDir: java, baseUri: base, env })] : []),
  ];
  const stuck = runs.find((x) => !x.ran);
  const r = !runs.length ? { ran: false, reason: "No exported tests in this run.", seconds: 0, results: [] }
    : stuck ?? { ran: true, seconds: Math.round(runs.reduce((n, x) => n + x.seconds, 0) * 10) / 10, results: runs.flatMap((x) => x.results) };
  const failed = r.results.filter((x) => x.status === "failed").length;
  if (!r.ran || failed) process.exitCode = 1;
  if (p.bool.json) return out({ run: rel(root, dir), target: base, ...r });
  if (!r.ran) return out(`not run: ${r.reason}`);
  return out([
    ...r.results.map((x) => `${pad(x.status, 8)} ${x.name}${x.message ? `\n         ${x.message}` : ""}`),
    "",
    `${r.results.filter((x) => x.status === "passed").length} passed, ${failed} failed, ${r.results.filter((x) => x.status === "skipped").length} skipped in ${r.seconds}s`,
    ...(failed ? ["A check written for a bug describes the fixed behaviour, so it fails until the bug is fixed."] : []),
  ].join("\n"));
}

/** A run folder from a path or a run id; the active run when none is given. */
function runFolder(root: string, arg?: string) {
  if (!arg) return currentRun(root);
  for (const c of [resolve(arg), join(root, "tripwire-runs", arg)]) if (existsSync(join(c, "run.json"))) return c;
  throw new Error(`No run folder at ${arg}. Give a folder in tripwire-runs/ or a run id (see \`tripwire runs\`).`);
}

const rel = (root: string, p: string) => { const r = relative(root, p); return r && !r.startsWith("..") && !isAbsolute(r) ? r.replaceAll("\\", "/") : p; };
const out = (x: unknown) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
const say = (msg: string) => process.stderr.write(`${msg}\n`);
const pad = (s: unknown, n: number) => String(s ?? "").padEnd(n);

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  let s = "";
  for await (const c of process.stdin) s += c;
  return s;
}

/** In a PR run only the change plan's agents (plus Change Impact, Recon, the Reviewer and the Report agent) may start. */
function prScopeBlock(root: string, agent: string): string | null {
  if (!agent.startsWith("tripwire-")) return null;
  let dir: string;
  try { dir = currentRun(root); } catch { return null; }
  try {
    const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
    if (run.kind !== "pr" || run.status === "finished") return null;
    const change = JSON.parse(readFileSync(join(dir, "change-impact.json"), "utf8"));
    const type = agent.slice("tripwire-".length);
    const allowed = change.plan?.allowedTypes ? [...change.plan.allowedTypes, "change-impact", "report"] : ["change-impact", "recon", "report"];
    return allowed.includes(type) ? null : `${type} is not in this PR's change plan (${allowed.join(", ")}). List what it would cover as uncovered instead.`;
  } catch { return null; }
}

/** PreToolUse hook: blocks browser navigation and shell HTTP calls to hosts outside the allowlist. */
async function guard(url?: string) {
  const root = findRoot();
  const cfg = await loadConfig(root);
  const urls: string[] = [];
  if (url) urls.push(url);
  else {
    const raw = await readStdin();
    if (!raw) { out("guard: no input"); return; }
    const ev = JSON.parse(raw);
    const input = ev.tool_input ?? {};
    const tool: string = ev.tool_name ?? "";
    if (tool.startsWith("mcp__playwright__")) {
      if (input.url) urls.push(input.url);
    } else if (["Read", "Grep", "Glob"].includes(tool) && !process.env.TRIPWIRE_DEV) {
      const where = `${input.file_path ?? ""} ${input.path ?? ""} ${input.pattern ?? ""}`;
      if (/ANSWERS\.md|demo-target/i.test(where)) {
        process.stderr.write("BLOCKED by Tripwire: agents test the demo app through its UI and API only, never its source or answer key.\n");
        process.exit(2);
      }
    } else if (tool === "Bash") {
      const cmd: string = input.command ?? "";
      const startsDemo = /^\s*(node demo-target\/server\.js|pnpm (-s )?demo)\b/.test(cmd);
      // Tripwire's own PR git reader (read-only, refuses secrets and the answer key) may name demo paths.
      const prGit = /^\s*pnpm (-s )?tripwire pr (diff|files|read|grep)\b[^;&|`$<>]*$/.test(cmd);
      if (!process.env.TRIPWIRE_DEV && (/ANSWERS\.md|verify-bugs/i.test(cmd) || (/demo-target/i.test(cmd) && !startsDemo && !prGit))) {
        process.stderr.write("BLOCKED by Tripwire: agents test the demo app through its UI and API only, never its source or answer key.\n");
        process.exit(2);
      }
      if (/\b(curl|wget|Invoke-WebRequest|iwr|http\s|httpie)\b/i.test(cmd)) {
        for (const m of cmd.matchAll(/https?:\/\/[^\s'"`]+/g)) urls.push(m[0]);
      }
    } else if (tool === "WebFetch") {
      if (input.url) urls.push(input.url);
    } else if (tool === "Agent" || tool === "Task") {
      const blocked = prScopeBlock(root, String(input.subagent_type ?? ""));
      if (blocked) { process.stderr.write(`BLOCKED by Tripwire: ${blocked}\n`); process.exit(2); }
    }
  }
  for (const u of urls) {
    let target = u;
    if (!/^[a-z]+:/i.test(target) && cfg.targets[0]) target = new URL(target, cfg.targets[0].url).href;
    const r = checkUrl(target, cfg);
    if (!r.allowed) {
      process.stderr.write(`BLOCKED by Tripwire: ${r.reason}\n`);
      process.exit(2);
    }
  }
  if (url) out(`allowed: ${url}`);
}

/** Opens a page on a simulated network with Tripwire's safety rules; reports timings and saves a screenshot. */
async function netLoad(root: string, cfg: Awaited<ReturnType<typeof loadConfig>>, url: string, profile: string, viewport: string, label?: string) {
  const core = await import("@tripwire/core");
  let dir: string;
  try { dir = currentRun(root); } catch { throw new Error("Start a run first: tripwire run new"); }
  const guard = new core.Guard(cfg);
  const kill = new core.KillSwitch();
  const rate = new core.RateLimiter();
  const session = new core.BrowserSession({ agentId: "net", runDir: dir, guard, rate, kill });
  try {
    await session.open(new URL(url).origin, "chromium", viewport);
    const ctx = { agentId: "net", root, runDir: dir, cfg, guard, vault: core.Vault.fromConfig(cfg), rate, kill, browser: session };
    const set = await core.executeTool(core.browserTools, "browser.setNetwork", { profile }, ctx);
    if (!set.ok) throw new Error(set.output);
    session.network = [];
    const t0 = Date.now();
    const nav = await session.goto(url);
    const loadMs = Date.now() - t0;
    const shot = await session.screenshot(label ?? `${profile}-${viewport}`);
    const notable = session.network.filter((n) => n.failure || n.blocked || (n.status ?? 0) >= 400 || (n.ms ?? 0) > 1500);
    return { url: nav.url, status: nav.status, profile, viewport, loadMs, requests: session.network.length, notable: notable.slice(0, 20), screenshot: shot };
  } finally {
    await session.close();
  }
}

// ---------- tripwire init ----------

async function initProject(dir: string, p: Parsed) {
  const core = await import("@tripwire/core");
  const env = choiceOpt(p, "env", ["staging", "preview", "production"] as const, "staging")!;
  let r: ReturnType<typeof core.writeStarter>;
  try { r = core.writeStarter(dir, { name: p.val.name, target: p.val.target ?? "http://localhost:3000", env }); }
  catch (e) { throw new UsageError(`--target: ${(e as Error).message}`); }
  return [
    r.configWritten ? `tripwire.config.ts  written: ${r.origin} (${env})` : `tripwire.config.ts  already here, left as it is`,
    r.gitignoreAdded.length ? `.gitignore          added ${r.gitignoreAdded.join(" ")}` : `.gitignore          already ignores what Tripwire writes`,
    "", "Next: put your provider key in .env (or run in Claude Code: \"Tripwire, test " + r.origin + "\"), then `tripwire run`.",
  ].join("\n");
}

// ---------- tripwire runs ----------

async function listRuns(root: string, limit: number) {
  const core = await import("@tripwire/core");
  const base = core.runsDir(root);
  if (!existsSync(base)) return [];
  const ids = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(base, d.name, "run.json"))).map((d) => d.name).sort().reverse().slice(0, limit);
  return ids.map((id) => {
    const dir = join(base, id);
    let meta: Record<string, any> = {};
    try { meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")); } catch {}
    const bugs = boardState(dir).filter((f) => f.type === "bug" && !f.duplicateOf);
    const sev = Object.fromEntries(["Critical", "High", "Medium", "Low"].map((s) => [s, bugs.filter((b) => b.severity === s).length]));
    const hashes = new Set(bugs.map((b) => b.hash));
    const tickets = Object.values(core.readLedger(dir).links).filter((l) => hashes.has(l.hash)).length;
    return {
      id, kind: String(meta.kind ?? "full"), mode: meta.mode === "app" ? "app" : "claude-code", status: String(meta.status ?? "running"),
      verdict: meta.verdict ?? null, project: meta.project ?? null, target: meta.target ?? null, startedAt: meta.startedAt ?? null,
      bugs: bugs.length, severity: sev, tickets, costUsd: meta.cost?.totalUsd ?? null,
      pr: meta.pr?.number ? `#${meta.pr.number}` : meta.pr?.head ? `${meta.pr.base}...${meta.pr.head}` : null,
    };
  });
}

// ---------- tickets ----------

const PUSH_SPEC: ArgSpec = { bool: ["dry-run", "traces", "json"], value: ["only", "to"], list: ["finding"] };

function printPush(r: import("@tripwire/core").PushResult, root: string, dir: string) {
  const verb: Record<string, string> = { created: "filed", linked: "linked", exists: "already filed", "would-create": "would file", failed: "FAILED" };
  const lines = [`${r.label}, run ${r.runId}${r.dryRun ? " (dry run: nothing filed)" : ""}`];
  for (const i of r.items) {
    lines.push(`  ${pad(i.findingId, 6)} ${pad(i.severity ?? "", 9)} ${pad(verb[i.action], 14)} ${pad(i.key ?? "", 10)} ${i.title}`);
    if (i.attached.length) lines.push(`         attached ${i.attached.join(", ")}`);
    for (const s of i.skippedFiles) lines.push(`         not attached ${s.path}: ${s.reason}`);
    for (const n of i.notes) lines.push(`         ${n}`);
    if (i.error) lines.push(`         ${i.error}`);
  }
  if (!r.items.length) lines.push("  no confirmed bugs to file");
  lines.push(r.dryRun
    ? `${r.items.filter((i) => i.action === "would-create").length} would be filed, ${r.linked} found on the tracker, ${r.existing} already filed`
    : `${r.created} filed, ${r.linked} linked, ${r.existing} already filed, ${r.failed} failed. Ledger: ${rel(root, join(dir, "..", "tickets.json"))}`);
  return lines.join("\n");
}

async function pushCommand(root: string, cfg: import("@tripwire/core").TripwireConfig, p: Parsed, to: string) {
  const core = await import("@tripwire/core");
  const dir = runFolder(root, p.pos[0]);
  const only = choiceOpt(p, "only", ["new"] as const);
  const json = !!p.bool.json;
  const log = json ? say : (m: string) => console.log(m);
  const opts: import("@tripwire/core").PushOptions = {
    dryRun: !!p.bool["dry-run"], onlyNew: only === "new", findings: p.list.finding, traces: !!p.bool.traces,
    feedback: core.readFeedback(dir),
    onProgress: (i, n, total) => { if (json) say(`${n}/${total} ${i.findingId} ${i.action}${i.key ? ` ${i.key}` : ""}`); },
  };
  let res: import("@tripwire/core").PushResult;
  if (to === "jira") {
    const s = core.resolveJira(cfg, process.env);
    opts.maxAttachmentMb = s.maxAttachmentMb;
    res = await core.pushTickets(dir, core.jiraSink(s), opts);
  } else {
    const name = to.replace(/^mcp:/, "");
    const servers = core.mcpServers(cfg);
    const server = servers[name];
    if (!server) {
      const hint = nearest(name, Object.keys(servers));
      throw new UsageError(`No MCP server "${name}" in tripwire.config.ts (mcp.servers).${hint ? ` Did you mean ${hint}?` : ""} \`tripwire mcp list\` shows them.`);
    }
    res = await core.withMcpSink(name, server, root, (sink) => core.pushTickets(dir, sink, opts));
  }
  // Bug files and report.html show the ticket keys, so bring them up to date (report.pdf only if there is one).
  if (!res.dryRun && (res.created || res.linked)) {
    const b = await core.buildReport(dir, { clips: false, pdf: existsSync(join(dir, "report.pdf")), feedback: opts.feedback });
    for (const e of b.errors) say(`report: ${e}`);
  }
  if (json) out(res); else log(printPush(res, root, dir));
  if (res.failed) process.exitCode = 1;
}

function toTarget(p: Parsed, fallback?: string) {
  const to = p.val.to ?? fallback;
  if (!to) throw new UsageError("Say where the tickets go: --to jira, or --to mcp:NAME (an MCP server in tripwire.config.ts).");
  if (to !== "jira" && !/^mcp:[a-z0-9][a-z0-9_-]*$/i.test(to)) throw new UsageError(`--to is jira or mcp:NAME (got "${to}").`);
  return to;
}

// ---------- App mode run ----------

async function appRun(root: string, cfg: import("@tripwire/core").TripwireConfig, p: Parsed) {
  const core = await import("@tripwire/core");
  const json = !!p.bool.json;
  const kind = choiceOpt(p, "kind", ["full", "smoke"] as const, "full")!;
  const failOn = choiceOpt(p, "fail-on", ["not-ready", "risks", "never"] as const, "not-ready")!;
  const challenge = choiceOpt(p, "challenge", ["serious", "all", "off"] as const, undefined);
  const target = p.val.target ?? cfg.targets[0].url;
  const r = checkUrl(target, cfg);
  if (!r.allowed) throw new Error(`BLOCKED: ${r.reason}`);
  const models = core.resolveModels(cfg);
  await ensureModels(models);
  const t0 = Date.now();
  const clock = () => { const s = Math.round((Date.now() - t0) / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
  const line = (who: string, msg: string) => (json ? process.stderr : process.stdout).write(`${clock()}  ${who.padEnd(24)} ${msg}\n`);
  const team = new core.Team({
    root, cfg, target, kind, challenge, ...(p.bool["fix-arena"] ? { fixArena: true } : {}),
    budgetUsd: numberOpt(p, "budget", { min: 0.01 }), concurrency: numberOpt(p, "concurrency", { min: 1, max: 16, int: true }),
    maxAgents: numberOpt(p, "max-agents", { min: 1, max: 200, int: true }), models,
    onEvent: (e) => {
      const who = e.agentId ?? "run";
      if (e.type === "agent.spawn") line(who, `spawned on ${e.model} (${(e.scope as string[]).join(", ")})`);
      else if (e.type === "agent.done") line(who, `${e.status} after ${e.stepsUsed ?? 0} steps${e.summary ? `: ${String(e.summary).slice(0, 140)}` : e.error ? `: ${String(e.error).slice(0, 140)}` : ""}`);
      else if (e.type === "tool" && (e.tool === "findings.post" || e.tool === "findings.review" || !e.ok)) line(who, `${e.tool} ${e.ok ? "" : "failed "}${String(e.output).replace(/\s+/g, " ").slice(0, 120)}`);
      else if (e.type === "tool" && (e.tool === "agent.spawn" || e.tool === "plan.write")) { /* shown by spawn/plan events */ }
      else if (e.type === "plan") line(who, `plan written: ${e.features} features, ${e.criticalFlows} critical flows`);
      else if (e.type === "agent.request") line(who, `asks the Lead for: ${e.need}`);
      else if (e.type === "agent.define") line("lead", `defined custom agent ${e.agentType}`);
      else if (e.type === "model.fallback") line(String(e.agentType), `switched model ${e.from} -> ${e.to}`);
      else if (e.type === "challenge.started") line("run", `challenge round: ${(e.findings as string[]).join(", ")} must survive a Skeptic before ${(e.findings as string[]).length === 1 ? "it counts" : "they count"}`);
      else if (e.type === "challenge.finished") line("run", `challenge round done: ${(e.survived as string[]).length} survived, ${(e.failed as string[]).length} thrown out${(e.notChallenged as string[]).length ? `, ${(e.notChallenged as string[]).length} never challenged` : ""}`);
      else if (e.type === "challenge.warning" || e.type === "report.warning") line("run", String(e.message));
      else if (e.type === "witness.started") line("run", `video witness: ${String(e.model).replace(/^[a-z]+:/, "")} is watching the bug clips`);
      else if (e.type === "witness.finished") line("run", `video witness done: ${(e.confirmed as string[]).length} shown on video, ${(e.contradicted as string[]).length} not shown (sent back to review), ${(e.unclear as string[]).length} unclear, ${(e.noClip as string[]).length} with no clip`);
      else if (e.type === "fixarena.started") line("run", `Fix Guide arena for ${(e.findings as string[]).join(", ")}: ${e.estimate}`);
      else if (e.type === "fixarena.done") line("run", `Fix Guide arena ${e.findingId}: ${e.winner ? `won by "${e.winner}"` : "no winner"}. ${String(e.reason).slice(0, 140)}`);
      else if (e.type === "crowd.dealt") line("run", `dealt ${(e.cards as string[]).length} cards (seed ${e.seed}): ${e.estimate}`);
      else if (e.type === "compile") line("run", `compiling report (verdict ${e.verdict}, ${e.confirmed} confirmed bugs)`);
    },
  });
  line("run", rel(root, team.run.dir));
  line("run", `models: lead ${models.lead.provider}:${models.lead.model}, strong ${models.strong.model}, cheap ${models.cheap.model}, reviewer ${models.reviewer.provider}:${models.reviewer.model}`);
  // Ctrl+C, or SIGTERM from CI cancelling the job: stop every agent and browser, then finish the run folder.
  const stop = (sig: string) => { line("run", `${sig === "SIGINT" ? "Stop pressed" : `${sig} received`}: stopping every agent and browser`); void team.run.kill.kill(`stopped from the terminal (${sig})`); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let res: Awaited<ReturnType<typeof team.start>>;
  try { res = await team.start(); } finally { process.off("SIGINT", stop); process.off("SIGTERM", stop); }
  const c = res.cost;
  line("run", `verdict ${res.verdict}, ${res.confirmed.length} confirmed bugs, $${c.totalUsd} (${c.budgetUsedPct}% of budget), ${c.totalTokens} tokens`);
  for (const b of res.confirmed) line("run", `  ${b.id} ${b.severity ?? ""} ${b.title}`);
  let saved: import("@tripwire/core").TimeSaved | null = null;
  try {
    saved = core.timeSaved(team.run.dir, root);
    line("run", `time saved: about ${core.hoursText(saved.handMinutes)} of hand testing done in ${saved.tripwireMinutes !== null ? core.hoursText(saved.tripwireMinutes) : "n/a"}${saved.faster ? ` (${saved.faster}x faster)` : ""}${saved.geminiUsd !== null ? `, Gemini cost $${saved.geminiUsd}` : ""}`);
  } catch { /* the report has it too */ }
  const notified = await core.notifyOnFinish(team.run.dir, cfg, root);
  for (const n of notified) line("run", `notify ${n.server}: ${n.ok ? n.message : `failed: ${n.message}`}`);
  const fails = failOn === "never" ? false
    : ["Not ready", "Incomplete", "FAIL", "INCOMPLETE"].includes(res.verdict) || (failOn === "risks" && ["Ready with risks", "WARN"].includes(res.verdict));
  if (fails) process.exitCode = 1;
  if (json) return out({ run: rel(root, team.run.dir), verdict: res.verdict, failed: fails, timeSaved: saved && { handMinutes: saved.handMinutes, tripwireMinutes: saved.tripwireMinutes, faster: saved.faster, geminiUsd: saved.geminiUsd }, bugs: res.confirmed.map((b) => ({ id: b.id, severity: b.severity, title: b.title })), cost: c, report: res.report ? rel(root, res.report) : null, notified });
  return out(res.report ? rel(root, res.report) : "no report written");
}

// ---------- main ----------

const NO_OPTS: ArgSpec = {};
function badSub(cmd: string, sub: string | undefined, subs: string[]): never {
  const hint = sub ? nearest(sub, subs) : undefined;
  throw new UsageError(`${sub ? `Unknown: tripwire ${cmd} ${sub}.` : `tripwire ${cmd} needs one of: ${subs.join(", ")}.`}${hint ? ` Did you mean \`tripwire ${cmd} ${hint}\`?` : ""} Try \`tripwire ${cmd} --help\`.`);
}

async function main() {
  const argv = process.argv.slice(2);
  const [cmd, sub, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    if (sub && !COMMAND_HELP[sub]) { const hint = nearest(sub, COMMANDS); throw new UsageError(`No command ${sub}.${hint ? ` Did you mean ${hint}?` : ""} Try \`tripwire help\`.`); }
    return out(sub ? COMMAND_HELP[sub] : OVERVIEW);
  }
  if (cmd === "--version" || cmd === "-v" || cmd === "version") return out(`tripwire ${VERSION}`);
  if (!COMMAND_HELP[cmd]) {
    const hint = nearest(cmd, COMMANDS);
    throw new UsageError(`No command ${cmd}.${hint ? ` Did you mean ${hint}?` : ""} Try \`tripwire help\`.`);
  }
  if (argv.slice(1).some((a) => a === "--help" || a === "-h")) return out(COMMAND_HELP[cmd]);

  if (cmd === "guard") { parseArgs(rest, NO_OPTS, "guard"); return guard(sub); }
  if (cmd === "doctor") {
    const p = parseArgs(argv.slice(1), { bool: ["json"] }, "doctor");
    const checks = await doctor();
    if (checks.some((c) => c.status === "fail")) process.exitCode = 1;
    return out(p.bool.json ? { ok: !checks.some((c) => c.status === "fail"), checks } : printChecks(checks));
  }
  if (cmd === "journeys") {
    const p = parseArgs(argv.slice(1), { bool: ["json", "all", "repair"] }, "journeys");
    const core = await import("@tripwire/core");
    const root = core.findRoot();
    const cfg = await core.loadConfig(root);
    const base = cfg.targets[0].url;
    const runsDir = join(root, "tripwire-runs");
    const dirs = p.bool.all
      ? (existsSync(runsDir) ? readdirSync(runsDir).sort().map((d) => join(runsDir, d)).filter((d) => existsSync(join(d, "exports", "journeys"))) : [])
      : [runFolder(root, p.pos[0])];
    // The same journey saved by several runs is replayed once, from the newest run.
    const byName = new Map<string, { dir: string; file: string; journey: import("@tripwire/core").Journey }>();
    for (const dir of dirs) for (const j of core.listJourneys(dir)) byName.set(j.journey.name, { dir, ...j });
    if (!byName.size) { process.exitCode = 1; return out(p.bool.json ? { journeys: [] } : "No saved journeys here. Agents save one when both browser engines agree on a named journey."); }
    const guard = new core.Guard(cfg), rate = new core.RateLimiter(), kill = new core.KillSwitch(), vault = core.Vault.fromConfig(cfg);
    process.once("SIGINT", () => { void kill.kill("stopped by user"); });
    const results = [];
    for (const { dir, file, journey } of byName.values()) {
      say(`replaying "${journey.name}"...`);
      const r = await core.replayJourney({ journey, baseUri: base, guard, rate, kill, vault, runDir: dir });
      core.saveJourneyResult(file, r);
      let repaired = false;
      if (r.repairs.length && p.bool.repair) { core.saveJourney(dir, base, core.repairJourney(journey, r.repairs), vault); repaired = true; }
      results.push({ ...r, run: rel(root, dir), repaired });
    }
    if (results.some((r) => !r.good)) process.exitCode = 1;
    if (p.bool.json) return out({ target: base, journeys: results });
    const way = (t: object) => Object.entries(t).filter(([k]) => k !== "exact").map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(" ");
    return out([
      ...results.flatMap((r) => [
        `${pad(r.outcome, 20)} ${r.name}  (${(r.ms / 1000).toFixed(1)}s)`,
        ...(r.passed ? [] : [`${" ".repeat(21)}step ${r.steps.at(-1)?.n}: ${r.steps.at(-1)?.detail}`]),
        ...r.repairs.map((x) => `${" ".repeat(21)}step ${x.step} was found another way: ${way(x.to)} instead of ${way(x.from)}${r.repaired ? " (saved)" : ""}`),
      ]),
      "",
      `${results.filter((r) => r.good).length} good, ${results.filter((r) => !r.good).length} need a look. No model was used.`,
      ...(results.some((r) => r.repairs.length && !r.repaired) ? ["Run again with --repair to save the new way of finding those elements. What a journey expects is never changed."] : []),
    ].join("\n"));
  }
  if (cmd === "engines") {
    const p = parseArgs(argv.slice(1), { bool: ["json"], list: ["env"], value: ["min-age"] }, "engines");
    const core = await import("@tripwire/core");
    if (p.pos[0] === "test") return apiTests(core, p);
    if (p.pos[0] === "updates") {
      const minAgeDays = numberOpt(p, "min-age", { min: 0, int: true });
      say("asking npm and Maven Central for the newest releases...");
      const rows = await core.checkUpdates({ minAgeDays });
      if (p.bool.json) return out(rows.map(({ name, job, pinned, latest, newerMajor, ageDays, state, advice, where, notes }) => ({ name, job, pinned, latest, newerMajor, ageDays, state, advice, where, notes })));
      const label = { current: "up to date", wait: "wait", update: "update", unknown: "unknown" } as const;
      return out([
        `${pad("Engine", 20)}${pad("Pinned", 10)}${pad("Newest", 10)}${pad("Released", 14)}What to do`,
        ...rows.map((r) => `${pad(r.name, 20)}${pad(r.pinned, 10)}${pad(r.latest ?? "?", 10)}${pad(r.ageDays === undefined ? "?" : `${r.ageDays} days ago`, 14)}${label[r.state]}${r.state === "current" && !r.newerMajor ? "" : `: ${r.advice.replace(/^Up to date\. /, "")}`}`),
        "",
        "Nothing was changed. An update is a pin change you review and test.",
        ...rows.filter((r) => r.state === "update" || r.state === "wait").map((r) => `  ${r.name} release notes: ${r.notes}`),
      ].join("\n"));
    }
    if (p.pos.length) throw new UsageError(`tripwire engines ${p.pos[0]}: the subcommands are "test" and "updates".`);
    let cfg: import("@tripwire/core").TripwireConfig | undefined;
    try { cfg = await core.loadConfig(core.findRoot()); } catch { /* no project here: report the machine only */ }
    const tools = core.toolchain();
    const [browsers, selenium, restAssured, vitest] = await Promise.all([core.browserEngines(), core.secondEngineStatus(), core.restAssuredStatus(tools), core.vitestStatus()]);
    const stack = core.detectStack(cfg?.repo);
    const env = cfg?.targets.some((t) => t.env === "production") ? "production" as const : "staging" as const;
    const seleniumOn = selenium.ok && cfg?.secondEngine !== false;
    const ui = core.pickEngines({ check: "ui", stack, selenium: seleniumOn, env });
    const api = core.pickEngines({ check: "api", stack, selenium: seleniumOn, tools });
    const report = {
      engines: {
        playwright: { ready: browsers.chromium, detail: browsers.chromium ? `Chromium${core.ENGINES.filter((e) => e !== "chromium" && browsers[e]).map((e) => `, ${e}`).join("")}` : "Chromium is not installed: run pnpm bootstrap" },
        selenium: { ready: selenium.ok, detail: selenium.ok ? selenium.detail : `not ready: ${selenium.detail}` },
        restAssured: { ready: restAssured.ok, detail: restAssured.ok ? restAssured.detail : `not ready: ${restAssured.detail}` },
        vitest: { ready: vitest.ok, detail: vitest.ok ? vitest.detail : `not ready: ${vitest.detail}` },
        zerosec: (() => {
          const z = core.zeroSec();
          const names: Record<string, string> = { "agent-config": "AI tool config", "scan-models": "model files", check: "dependencies" };
          return { ready: !!z, detail: z ? `${z.version}: ${z.checks.filter((c) => c in names).map((c) => names[c]).join(", ")} (${z.bin.split("\\").join("/")})` : `not installed, optional. ${core.zeroInstallHint()}` };
        })(),
        codegraph: (() => {
          const c = core.codegraph();
          let where: string | undefined;
          try { where = cfg?.repo ?? core.findRoot(); } catch { where = process.cwd(); }
          const found = where ? core.findCodeMap(where) : undefined;
          const map = found ? `map of this project at ${found.db.split("\\").join("/")}` : "no map of this project yet: run `codegraph init` in it";
          return { ready: !!c, map: found?.db, detail: c ? `${c.version} (${c.bin.split("\\").join("/")}), ${map}` : found ? `the command is not installed, but there is a ${map}: Tripwire reads it as it is` : `not installed, optional. ${core.codegraphInstallHint()}` };
        })(),
      },
      project: { stack: stack.length ? stack : "no repository linked (repo in tripwire.config.ts)", secondEngine: cfg?.secondEngine === false ? "off in the config" : "on" },
      picks: { browser: ui, api },
    };
    if (p.bool.json) return out(report);
    const mark = (ok: boolean) => (ok ? "ready    " : "not ready");
    return out([
      `Playwright          ${mark(report.engines.playwright.ready)} ${report.engines.playwright.detail}`,
      `Selenium WebDriver  ${mark(report.engines.selenium.ready)} ${report.engines.selenium.detail}`,
      `REST Assured        ${mark(report.engines.restAssured.ready)} ${report.engines.restAssured.detail}`,
      `Vitest              ${mark(report.engines.vitest.ready)} ${report.engines.vitest.detail}`,
      `0security           ${mark(report.engines.zerosec.ready)} ${report.engines.zerosec.detail}`,
      `CodeGraph           ${mark(report.engines.codegraph.ready)} ${report.engines.codegraph.detail}`,
      "",
      `Browser checks: ${ui.primary}${ui.second ? `, re-checked by ${ui.second}` : ""}`,
      ...ui.why.map((w) => `  ${w}`),
      `API checks: ${api.primary}${api.second ? `, re-checked by ${api.second}` : ""}${api.handover ? `, handed over as ${api.handover} tests` : ""}`,
      ...api.why.map((w) => `  ${w}`),
    ].join("\n"));
  }
  if (cmd === "init") {
    const p = parseArgs(argv.slice(1), { value: ["name", "target", "env"] }, "init");
    if (p.pos.length) throw new UsageError("tripwire init takes no folder: run it inside the project.");
    return out(await initProject(resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd()), p));
  }
  if (cmd === "mcp" && argv[1] === "serve") {
    // The connector serves whatever project it was started in, set up or not: a plugin starts it
    // in the folder the person has open, and its setup tool can create the config.
    parseArgs(argv.slice(2), NO_OPTS, "mcp serve");
    const core = await import("@tripwire/core");
    const dir = resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
    try { const r = core.findRoot(dir); if (existsSync(join(r, ".env"))) process.loadEnvFile(join(r, ".env")); } catch { /* not set up yet */ }
    await core.serveProject(dir, VERSION);
    return;
  }

  const root = findRoot();
  // App-mode keys live in .env (never committed). Values are never printed.
  if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));
  const cfg = await loadConfig(root);
  const all = argv.slice(1);

  switch (cmd) {
    case "connect": {
      const p = parseArgs(all, { bool: ["check", "remove", "json"], value: ["client", "project"] }, "connect");
      const core = await import("@tripwire/core");
      const { fileURLToPath } = await import("node:url");
      const entry = fileURLToPath(import.meta.url);
      const client = choiceOpt(p, "client", ["claude", "cursor"] as const, "claude")!;
      const tool = core.CONNECT_CLIENTS[client];
      const projectDir = resolve(p.val.project ?? root);
      if (!existsSync(projectDir)) throw new UsageError(`--project ${projectDir}: that folder does not exist.`);
      if (p.bool.remove) {
        const r = core.removeConnector({ client, projectDir });
        return out(p.bool.json ? r : r.removed ? `Removed Tripwire from ${r.file}. Restart ${tool.name} to finish.` : `Tripwire was not in ${r.file}. Nothing changed.`);
      }
      // Test first: there is no point adding a connector that cannot start.
      say("testing the connection...");
      const test = await core.verifyConnector(root, entry);
      if (!test.ok) {
        process.exitCode = 1;
        if (p.bool.json) return out({ connected: false, reason: test.reason });
        return out([`Not connected: ${test.reason}`, "", "Nothing was added. Run `pnpm tripwire doctor` to see what needs fixing, then try again."].join("\n"));
      }
      const tested = `Connected in ${(test.ms / 1000).toFixed(1)}s. Project "${test.project}", ${test.targets!.length} address${test.targets!.length === 1 ? "" : "es"} it may test, ${test.tools!.length} tools.`;
      if (p.bool.check) return out(p.bool.json ? { connected: true, ...test } : [tested, ...test.targets!.map((t) => `  ${t.url} (${t.env})`)].join("\n"));
      const r = core.installConnector({ client, projectDir, root, cliEntry: entry });
      if (p.bool.json) return out({ connected: true, ...test, ...r });
      const did = { created: "Created", added: "Added Tripwire to", updated: "Updated Tripwire in", "already set": "Tripwire was already in" }[r.change];
      return out([
        `Step 1 of 3, done: ${tested}`,
        `Step 2 of 3, done: ${did} ${r.file} (${tool.name}).${r.change === "added" || r.change === "updated" ? " Other servers in that file were not touched." : ""}`,
        `Step 3 of 3, yours: ${tool.after}`,
        "",
        `Then ask ${tool.name}: "Is Tripwire connected?"`,
        `It should answer with your project name, "${test.project}". After that, try: "Use Tripwire to check the site and fix what it finds."`,
        "",
        "To undo: tripwire connect --remove" + (client === "claude" ? "" : ` --client ${client}`) + (p.val.project ? ` --project "${p.val.project}"` : ""),
      ].join("\n"));
    }
    case "check": {
      const p = parseArgs(all, { bool: ["json", "no-phone"], value: ["max-pages"] }, "check");
      const core = await import("@tripwire/core");
      const url = p.pos[0] ?? cfg.targets[0].url;
      const allowed = checkUrl(url, cfg);
      if (!allowed.allowed) { process.exitCode = 2; throw new Error(`BLOCKED: ${allowed.reason}`); }
      const r = await core.siteCheck({ root, cfg, url, maxPages: numberOpt(p, "max-pages", { min: 1, max: 40, int: true }), phone: !p.bool["no-phone"], onProgress: say });
      if (r.verdict !== "Ready") process.exitCode = 1;
      if (p.bool.json) return out({ ...r, dir: rel(root, r.dir) });
      return out([
        `${r.verdict}: ${r.findings.filter((f) => f.type === "bug").length} problem${r.findings.filter((f) => f.type === "bug").length === 1 ? "" : "s"} (${r.counts.High} High, ${r.counts.Medium} Medium, ${r.counts.Low} Low)`,
        `${r.pages.length} pages opened, ${r.linksTested} links tested, ${r.seconds}s. No AI model was used.`,
        "",
        ...r.findings.map((f) => `${pad(f.id, 6)} ${pad(f.severity ?? "", 8)} ${f.title}`),
        ...(r.findings.length ? [""] : []),
        "Not checked:",
        ...r.notChecked.map((n) => `  ${n}`),
        "",
        `Run folder: ${rel(root, r.dir)}`,
        ...(r.findings.some((f) => f.type === "bug") ? ["Next: `tripwire fix-prompt` gives you the bugs as a message to paste into your AI coding tool. `tripwire report` builds the report."] : []),
      ].join("\n"));
    }
    case "security": {
      const p = parseArgs(all, { bool: ["json", "deps", "no-0security"], value: ["import", "sarif"] }, "security");
      const core = await import("@tripwire/core");
      if (p.val.import) {
        const file = resolve(p.val.import);
        if (!existsSync(file)) throw new UsageError(`--import ${file}: that file does not exist.`);
        const r = core.importSarif({ root, cfg, file });
        if (p.bool.json) return out({ ...r, dir: rel(root, r.dir) });
        return out([`Imported ${r.imported} finding${r.imported === 1 ? "" : "s"} (${r.counts.Critical} Critical, ${r.counts.High} High, ${r.counts.Medium} Medium, ${r.counts.Low} Low). Tripwire did not re-test them.`, `Run folder: ${rel(root, r.dir)}`].join("\n"));
      }
      const folder = resolve(p.pos[0] ?? root);
      if (!existsSync(folder)) throw new UsageError(`${folder} does not exist.`);
      const r = await core.securityCheck({ root, cfg, folder, dependencies: p.bool.deps, zerosec: !p.bool["no-0security"], version: VERSION, onProgress: say });
      if (p.val.sarif) { writeFileSync(resolve(p.val.sarif), readFileSync(join(r.dir, "evidence", "security-ai-tools.sarif"))); say(`wrote ${p.val.sarif}`); }
      if (r.verdict !== "Ready") process.exitCode = 1;
      if (p.bool.json) return out({ ...r, dir: rel(root, r.dir) });
      const z = r.engines.zerosec;
      return out([
        `${r.verdict}: ${r.counts.Critical} Critical, ${r.counts.High} High, ${r.counts.Medium} Medium, ${r.counts.Low} Low`,
        `${r.engines.tripwire.files} AI tool file${r.engines.tripwire.files === 1 ? "" : "s"} read${z ? `, 0security ${z.version} ran ${z.ran.length ? z.ran.join(", ") : "nothing it could add"}${z.agreed ? ` and agreed on ${z.agreed}` : ""}` : ""}, ${r.seconds}s. No AI model was used.`,
        "",
        ...r.findings.map((f) => `${pad(f.id, 6)} ${pad(f.severity ?? "", 8)} ${f.title}${f.page ? `  (${f.page})` : ""}`),
        ...(r.findings.length ? [""] : []),
        "Not checked:",
        ...r.notChecked.map((n) => `  ${n}`),
        "",
        `Run folder: ${rel(root, r.dir)}`,
        ...(r.findings.some((f) => f.type === "bug") ? ["Next: `tripwire fix-prompt` gives you the findings as a message for your AI coding tool."] : []),
      ].join("\n"));
    }
    case "fix-prompt": {
      const p = parseArgs(all, { bool: ["copy", "json"], value: ["min-severity"], list: ["finding"] }, "fix-prompt");
      const core = await import("@tripwire/core");
      const dir = runFolder(root, p.pos[0]);
      const r = core.fixPrompt(dir, { ids: p.list.finding, minSeverity: choiceOpt(p, "min-severity", ["Critical", "High", "Medium", "Low"] as const) });
      if (!r.bugs) { process.exitCode = 1; return out(p.bool.json ? { run: rel(root, dir), bugs: 0, prompt: "" } : `No confirmed bugs to fix in ${rel(root, dir)}.`); }
      if (p.bool.copy) {
        const { spawnSync } = await import("node:child_process");
        const tool = process.platform === "win32" ? ["clip"] : process.platform === "darwin" ? ["pbcopy"] : ["xclip", "-selection", "clipboard"];
        // Windows' clip reads the console code page, so send UTF-16 with a byte-order mark to keep every character.
        const input = process.platform === "win32" ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(r.prompt, "utf16le")]) : r.prompt;
        const c = spawnSync(tool[0], tool.slice(1), { input });
        say(c.status === 0 ? `copied the fix prompt for ${r.bugs} bug${r.bugs === 1 ? "" : "s"} (${r.ids.join(", ")}) to the clipboard` : `could not reach the clipboard (${tool[0]}): the prompt is printed below`);
        if (c.status === 0) return;
      }
      return out(p.bool.json ? { run: rel(root, dir), bugs: r.bugs, ids: r.ids, prompt: r.prompt } : r.prompt);
    }
    case "run":
    case "start": {
      if (cmd === "start" || sub === undefined || sub.startsWith("--")) {
        return appRun(root, cfg, parseArgs(all, { bool: ["json", "fix-arena"], value: ["kind", "budget", "concurrency", "target", "max-agents", "fail-on", "challenge"] }, cmd));
      }
      if (sub === "new") {
        const p = parseArgs(rest, { value: ["kind", "target"] }, "run new");
        const kind = choiceOpt(p, "kind", ["full", "smoke", "regression", "pr"] as const, "full")!;
        const target = p.val.target ?? cfg.targets[0].url;
        const r = checkUrl(target, cfg);
        if (!r.allowed) throw new Error(`BLOCKED: ${r.reason}`);
        // The challenge round applies in this mode too (pull request runs keep their base-branch check instead).
        return out(newRun(root, { project: cfg.name, kind, target, env: r.target?.env, challenge: kind === "pr" ? "off" : cfg.challenge ?? "serious" }));
      }
      if (sub === "current") { parseArgs(rest, NO_OPTS, "run current"); return out(currentRun(root)); }
      if (sub === "agent") {
        // Claude Code mode: the Lead records each sub-agent's result, so reports and PR comments say what ran.
        const p = parseArgs(rest, { value: ["type", "status", "summary"] }, "run agent");
        const id = p.pos[0];
        if (!id || !/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw new UsageError("tripwire run agent <id> --type <type> --status PASS|FAIL|BLOCKED|PARTIAL [--summary text]");
        const status = String(p.val.status ?? "").toUpperCase();
        if (!["PASS", "FAIL", "BLOCKED", "PARTIAL"].includes(status)) throw new UsageError("--status is PASS, FAIL, BLOCKED or PARTIAL");
        const dir = currentRun(root);
        mkdirSync(join(dir, "agents"), { recursive: true });
        // Keeps what is already on file for this agent, such as the tester card it was dealt.
        let before: Record<string, unknown> = {};
        try { before = JSON.parse(readFileSync(join(dir, "agents", `${id}.json`), "utf8")); } catch { /* first record */ }
        const rec = { ...before, id, type: p.val.type ?? (before.type as string | undefined) ?? id.replace(/-\d+$/, ""), status: "done", endedAt: new Date().toISOString(), result: { output: { status, summary: p.val.summary ?? "" } } };
        writeFileSync(join(dir, "agents", `${id}.json`), JSON.stringify(rec, null, 2));
        return out(`recorded ${id} (${rec.type}): ${status}`);
      }
      if (sub === "finish") {
        const p = parseArgs(rest, { value: ["verdict"] }, "run finish");
        const dir = currentRun(root);
        const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
        // Same rule as App mode: a serious bug that never got its challenge is not confirmed, and the run cannot come out Ready.
        const core = await import("@tripwire/core");
        const v = core.verdictAfterChallenge(dir, core.challengePolicy(dir), p.val.verdict ?? meta.verdict);
        writeFileSync(join(dir, "run.json"), JSON.stringify({ ...meta, status: "finished", endedAt: new Date().toISOString(), verdict: v.verdict, ...(v.notes.length ? { verdictNotes: v.notes } : {}) }, null, 2));
        if (v.notChallenged.length) return out({ finished: rel(root, dir), verdict: v.verdict, said: p.val.verdict, notes: v.notes, next: `Run the challenge round on ${v.notChallenged.join(", ")} (tripwire-skeptic, then a defender, then tripwire-reviewer), then run this command again.` });
        return out(v.notes.length ? { finished: rel(root, dir), verdict: v.verdict, notes: v.notes } : `finished ${dir}`);
      }
      return badSub("run", sub, ["new", "current", "agent", "finish"]);
    }
    case "board": {
      if (sub === "post") {
        const p = parseArgs(rest, { value: ["file"] }, "board post");
        const raw = p.val.file ? readFileSync(p.val.file, "utf8") : p.pos.join(" ");
        if (!raw.trim()) throw new UsageError("tripwire board post '<json>' or --file finding.json");
        const r = postFinding(currentRun(root), JSON.parse(raw));
        return out({ id: r.entry.id, type: r.entry.type, gated: r.gated ? "no evidence: stored as needs_review" : undefined, duplicateOf: r.duplicateOf });
      }
      if (sub === "list") {
        const p = parseArgs(rest, { value: ["type"] }, "board list");
        const all = boardState(currentRun(root)).filter((e) => !p.val.type || e.type === p.val.type);
        return out(all.map((e) => ({ id: e.id, agent: e.agent, type: e.type, severity: e.severity, title: e.title, page: e.page, duplicateOf: e.duplicateOf, reviewedBy: e.reviewedBy, onBase: e.onBase })));
      }
      if (sub === "challenge") {
        // tripwire board challenge [F-001 ...]: the claim, the attacks and the answers, plus who still owes what.
        const p = parseArgs(rest, { bool: ["json"] }, "board challenge");
        const core = await import("@tripwire/core");
        const dir = currentRun(root);
        const policy = core.challengePolicy(dir);
        const sum = core.challengeSummary(dir, policy);
        if (p.bool.json || !p.pos.length) {
          const state = core.challengeState(dir);
          return out({ policy, ...sum, rounds: [...state.values()].filter((s) => !p.pos.length || p.pos.includes(s.findingId)).map((s) => ({ findingId: s.findingId, phase: s.phase, survived: s.outcome?.survived, score: s.outcome?.total, attacks: s.attacks.map((a) => ({ n: a.n, level: a.level, state: a.state, title: a.title })) })) });
        }
        return out(core.challengeBrief(dir, p.pos));
      }
      if (sub === "witness") {
        // tripwire board witness: Gemini watches the clip of every serious bug that survived and says whether it shows the bug.
        parseArgs(rest, {}, "board witness");
        const core = await import("@tripwire/core");
        const dir = currentRun(root);
        const issues = core.googleIssues();
        if (issues.length) throw new Error(`The video witness needs Gemini: ${issues.map((i) => `${i.problem}. ${i.fix}`).join(" ")}`);
        const provider = core.createProvider({ provider: "google", model: core.DEFAULT_MODELS.google.strong });
        const warnings: string[] = [];
        const sum = await core.witnessBugs(dir, provider, { onWarn: (m) => warnings.push(m) });
        const st = core.challengeState(dir);
        return out({ via: core.googleVia(), ...sum, warnings, lines: Object.fromEntries([...st.values()].filter((x) => x.witness).map((x) => [x.findingId, core.witnessLine(x.witness!)])) });
      }
      if (sub === "attack" || sub === "defend" || sub === "judge") {
        const p = parseArgs(rest, { value: ["file", "as"] }, `board ${sub}`);
        const raw = p.val.file ? readFileSync(p.val.file, "utf8") : p.pos.join(" ");
        if (!raw.trim() || !p.val.as) throw new UsageError(`tripwire board ${sub} --as <your agent id> '<json>' (or --file f.json). See \`tripwire help board\`.`);
        const core = await import("@tripwire/core");
        const dir = currentRun(root);
        const j = JSON.parse(raw);
        const by = p.val.as;
        if (sub === "attack") {
          if (!/^skeptic(-\d+)?$/.test(by)) throw new Error("only a Skeptic attacks findings (--as skeptic-1).");
          const i = z.object({ findingId: z.string(), attacks: z.array(core.AttackInput).max(core.MAX_ATTACKS).default([]), none: z.string().min(15).optional() }).parse(j);
          const s = core.attackFinding(dir, by, i.findingId, i.attacks, i.none);
          return out({ findingId: i.findingId, attacks: s.attacks.map((a) => `${a.n}. [${a.level}] ${a.title}`) });
        }
        if (sub === "defend") {
          if (/^(skeptic|reviewer)(-\d+)?$/.test(by)) throw new Error("the Skeptic attacks and the Reviewer judges. Neither defends.");
          const i = z.object({ findingId: z.string(), answers: z.array(core.AnswerInput).min(1) }).parse(j);
          const s = core.defendFinding(dir, by, i.findingId, i.answers);
          return out({ findingId: i.findingId, attacks: s.attacks.map((a) => `${a.n}. [${a.level}] ${a.state}`) });
        }
        if (!/^reviewer(-\d+)?$/.test(by)) throw new Error("only a Reviewer judges a challenge (--as reviewer-1).");
        const i = z.object({
          findingId: z.string(), reproduced: z.boolean(), freshEvidence: z.array(z.string()).default([]),
          scores: z.record(z.string(), z.number().min(0).max(10)), rulings: z.array(core.RulingInput).default([]),
          severity: z.enum(["Critical", "High", "Medium", "Low"]).optional(), reason: z.string().min(15),
        }).parse(j);
        return out(core.judgeFinding(dir, by, i.findingId, i));
      }
      return badSub("board", sub, ["post", "list", "challenge", "attack", "defend", "judge", "witness"]);
    }
    case "accounts": {
      // Test accounts for the run. The list shows roles and emails. Sub-agents in Claude Code mode
      // add --for-agents to get the passwords too, because they cannot read .env (and must not).
      const p = parseArgs(all, { bool: ["for-agents", "json"] }, "accounts");
      const core = await import("@tripwire/core");
      const vault = core.Vault.fromConfig(cfg);
      const list = vault.describe().map((a) => ({ role: a.role, email: a.email, ...(p.bool["for-agents"] ? { password: vault.fill(a.password) } : {}) }));
      if (!list.length) return out(p.bool.json ? [] : "No test accounts are configured. Add them to TRIPWIRE_TEST_ACCOUNTS in .env (see .env.example), never real users.");
      return out(p.bool.json || p.bool["for-agents"] ? list : list.map((a) => `${pad(a.role, 16)} ${a.email}`).join("\n"));
    }
    case "cards": {
      const core = await import("@tripwire/core");
      if (sub === "list") {
        parseArgs(rest, NO_OPTS, "cards list");
        const cat = core.loadCatalogue(root);
        return out({ combinations: core.comboCount(cat), personas: cat.personas.map((p) => p.name), tours: cat.tours.map((t) => t.name), techniques: cat.techniques.map((t) => t.name), edit: "playbooks/cards.json" });
      }
      if (sub === "deal") {
        // Claude Code mode: deal cards for a crowd of testers. Each card is recorded under the agent id it is for,
        // so the report can say which cards found bugs. The Lead pastes each card's notes into that sub-agent's prompt.
        const p = parseArgs(rest, { value: ["type", "count", "seed"], bool: ["dry-run"] }, "cards deal");
        const type = p.val.type ?? "exploratory";
        if (!/^[a-z][a-z0-9-]*$/.test(type)) throw new UsageError("--type is an agent type, like exploratory");
        const count = numberOpt(p, "count", { min: 2, max: 12, int: true }) ?? 3;
        const seed: number | string = p.val.seed === undefined ? core.freshSeed() : /^\d+$/.test(p.val.seed) ? Number(p.val.seed) : p.val.seed;
        const cards = core.deal(count, seed, core.loadCatalogue(root));
        const dry = !!p.bool["dry-run"];
        const dir = dry ? undefined : currentRun(root);
        const taken = dir && existsSync(join(dir, "agents")) ? readdirSync(join(dir, "agents")).filter((f) => f.startsWith(`${type}-`)).map((f) => Number(/-(\d+)\.json$/.exec(f)?.[1] ?? 0)) : [];
        let n = Math.max(0, ...taken);
        const dealt = cards.map((card) => {
          const id = `${type}-${++n}`;
          const rec = { id: core.cardId(card), label: core.cardLabel(card), persona: card.persona.name, tour: card.tour.name, technique: card.technique.name, seed };
          if (dir) { mkdirSync(join(dir, "agents"), { recursive: true }); writeFileSync(join(dir, "agents", `${id}.json`), JSON.stringify({ id, type, status: "queued", card: rec }, null, 2)); }
          return { agentId: id, card: rec.label, profile: card.persona.profile, notes: core.cardNotes(card) };
        });
        return out({ seed, type, dealt, next: "Spawn one sub-agent per entry with the same scope text for all of them, give each its agentId, and paste its notes into its prompt. Each sets its persona's screen with browser_resize (profile.viewport); touch, locale and network speed apply only in App mode. Repeat this deal with --seed." });
      }
      return badSub("cards", sub, ["deal", "list"]);
    }
    case "crowd": {
      const core = await import("@tripwire/core");
      if (sub === "compare") {
        // tripwire crowd compare <base run> <head run>: who made it before and not now.
        const p = parseArgs(rest, { bool: ["json"] }, "crowd compare");
        if (p.pos.length !== 2) throw new UsageError("tripwire crowd compare <base run> <head run>");
        const [a, b] = p.pos.map((x) => runFolder(root, x));
        const ra = core.readCrowd(a), rb = core.readCrowd(b);
        if (!ra || !rb) throw new Error(`${!ra ? p.pos[0] : p.pos[1]} is not a crowd run (no crowd.json).`);
        const c = core.compareCrowds(ra, rb, rel(root, a));
        if (p.bool.json) return out(c);
        return out([
          `Base ${c.base.reached} of ${c.base.users} reached the goal, head ${c.head.reached} of ${c.head.users} (${c.delta > 0 ? "+" : ""}${c.delta}).`,
          ...(c.lost.length ? [`Made it before, not now: ${c.lost.join(", ")}`] : []),
          ...(c.gained.length ? [`Make it now, did not before: ${c.gained.join(", ")}`] : []),
          ...c.byPersona.filter((x) => x.delta).map((x) => `  ${pad(x.persona, 22)} ${x.base} -> ${x.head}`),
          ...(c.warning ? [c.warning] : []),
        ].join("\n"));
      }
      if (sub === "new" || sub === "record" || sub === "finish") {
        // Claude Code mode: the session runs the crowd with sub-agents, Tripwire deals the personas and does the counting.
        const planFile = (dir: string) => join(dir, "crowd-plan.json");
        if (sub === "new") {
          const p = parseArgs(rest, { value: ["users", "goal", "seed", "target"] }, "crowd new");
          const users = numberOpt(p, "users", { min: 2, max: 50, int: true }) ?? cfg.crowd?.users ?? 5;
          const seed: number | string = p.val.seed === undefined ? core.freshSeed() : /^\d+$/.test(p.val.seed) ? Number(p.val.seed) : p.val.seed;
          const goal = core.resolveGoal(cfg, p.val.goal);
          const target = p.val.target ?? cfg.targets[0].url;
          const r = checkUrl(target, cfg);
          if (!r.allowed) throw new Error(`BLOCKED: ${r.reason}`);
          const runPath = newRun(root, { project: cfg.name, kind: "crowd", target, env: r.target?.env, challenge: "off" });
          const dir = currentRun(root);
          const cards = core.deal(users, seed, core.loadCatalogue(root));
          const plan = { goal, seed, target, start: new URL(goal.start ?? "/", target).href, users: cards.map((c, i) => ({ id: `user-${i + 1}`, persona: c.persona.name, patience: c.persona.patience ?? 25, profile: c.persona.profile })) };
          writeFileSync(planFile(dir), JSON.stringify(plan, null, 2));
          return out({
            run: runPath, goal: goal.name, start: plan.start, seed,
            users: cards.map((c, i) => ({ id: `user-${i + 1}`, persona: c.persona.name, patience: c.persona.patience ?? 25, viewport: c.persona.profile.viewport ?? "1440x900", keyboardOnly: !!c.persona.profile.keyboardOnly, who: c.persona.how })),
            next: "Spawn one tripwire-crowd-user sub-agent per user, ONE AT A TIME (they share one browser in this mode, so never two at once). Give each its id, persona text, patience, viewport, the goal and the start URL. Each ends by running `tripwire crowd record`. Then run `tripwire crowd finish`.",
          });
        }
        const dir = currentRun(root);
        if (!existsSync(planFile(dir))) throw new Error("The current run is not a crowd run. Start one with `tripwire crowd new`.");
        const plan = JSON.parse(readFileSync(planFile(dir), "utf8")) as { goal: import("@tripwire/core").CrowdGoalT; seed: number | string; target: string; start: string; users: { id: string; persona: string; patience: number; profile: Record<string, unknown> }[] };
        if (sub === "record") {
          const p = parseArgs(rest, { value: ["as", "file"] }, "crowd record");
          const raw = p.val.file ? readFileSync(p.val.file, "utf8") : p.pos.join(" ");
          const who = plan.users.find((u) => u.id === p.val.as);
          if (!who) throw new UsageError(`tripwire crowd record --as <user id> '<json>'. Users in this crowd: ${plan.users.map((u) => u.id).join(", ")}.`);
          const i = z.object({
            ended: z.enum(["done", "gave_up", "out_of_patience"]),
            text: z.string().min(8).describe("the claim, or why the user gave up"),
            urls: z.array(z.string()).min(1).describe("every page address the user was on, in order"),
            steps: z.number().int().min(0),
            evidence: z.array(z.string()).default([]),
          }).parse(JSON.parse(raw || "{}"));
          const missing = i.evidence.find((e) => !existsSync(join(dir, e)));
          if (missing) throw new Error(`Evidence file not found: ${missing}. Save the screenshot under the run's evidence/ folder first.`);
          for (const u of i.urls) { const ok = checkUrl(u, cfg); if (!ok.allowed) throw new Error(`BLOCKED: ${ok.reason}`); }
          mkdirSync(join(dir, "crowd"), { recursive: true });
          writeFileSync(join(dir, "crowd", `${who.id}.json`), JSON.stringify(i, null, 2));
          return out(`recorded ${who.id} (${who.persona}): ${i.ended}`);
        }
        parseArgs(rest, NO_OPTS, "crowd finish");
        const users = plan.users.map((u) => {
          const f = join(dir, "crowd", `${u.id}.json`);
          const rec = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) as { ended: "done" | "gave_up" | "out_of_patience"; text: string; urls: string[]; steps: number; evidence: string[] } : undefined;
          // Milestones by address are checked here against the pages the user reported. Text milestones cannot be checked in this mode.
          const seen = rec ? plan.goal.milestones.filter((m) => m.url && !m.text && rec.urls.some((x) => core.milestoneHit(m, x, ""))).map((m) => m.name) : [];
          // When the goal's last milestone checks page text, this mode cannot verify it, so "reached" falls back to the user's claim (verified: null).
          const checkable = plan.goal.milestones.at(-1)?.text ? { ...plan.goal, milestones: [] } : plan.goal;
          const { outcome, verified } = rec
            ? core.outcomeOf({ said: rec.ended === "out_of_patience" ? undefined : rec.ended, status: rec.ended === "out_of_patience" ? "out_of_steps" : "done", goal: checkable, milestones: seen })
            : { outcome: "error" as const, verified: false };
          const prof = u.profile as { viewport?: string; touch?: boolean; keyboardOnly?: boolean };
          return {
            id: u.id, persona: u.persona, device: [prof.viewport ?? "1440x900", prof.keyboardOnly && "keyboard only"].filter(Boolean).join(", "),
            outcome, verified, steps: rec?.steps ?? 0, patience: u.patience, where: core.placeOf(rec?.urls.at(-1) ?? plan.start), milestones: seen,
            ...(rec ? { said: rec.text } : { said: "No record: this user's sub-agent never reported back." }), evidence: rec?.evidence ?? [], costUsd: 0,
          } satisfies import("@tripwire/core").CrowdUser;
        });
        const result = core.summarize(plan.goal, plan.seed, plan.target, users);
        core.writeCrowd(dir, result);
        for (const s of result.stuckAt.filter((x) => x.users.length >= 3)) {
          postFinding(dir, {
            agent: "crowd", type: "needs_review", title: `${s.users.length} of ${users.length} crowd users stopped at ${s.where}`.slice(0, 140), page: s.where,
            expected: `Users can get past this page on the way to "${plan.goal.name}".`,
            actual: `Users ${s.users.join(", ")} did not reach the goal and ended on this page. In their own words: ${users.filter((u) => s.users.includes(u.id)).map((u) => `${u.id} (${u.persona}): ${u.said}`).join(" | ").slice(0, 900)}`,
            evidence: s.evidence.map((path) => ({ kind: "screenshot", path, caption: "Where a crowd user stopped" })),
          });
        }
        const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
        writeFileSync(join(dir, "run.json"), JSON.stringify({ ...meta, status: "finished", endedAt: new Date().toISOString(), verdict: core.crowdLine(result), crowd: { users: users.length, seed: plan.seed, goal: plan.goal.name, counts: result.counts } }, null, 2));
        writeFileSync(join(dir, "report.md"), `# ${cfg.name}: crowd report\n\n**${core.crowdLine(result)}** (goal: ${plan.goal.name}, seed ${plan.seed}).\n`);
        const built = await core.buildReport(dir, { clips: false, pdf: true });
        return out({ run: rel(root, dir), result: core.crowdLine(result), counts: result.counts, funnel: result.funnel, stuckAt: result.stuckAt.map((s) => ({ where: s.where, users: s.users })), report: rel(root, built.html || join(dir, "report.html")), note: plan.goal.milestones.some((m) => m.text) ? "Text milestones are not checked in Claude Code mode; address milestones are, against the pages each user reported." : undefined });
      }
      const p = parseArgs(all, { bool: ["json", "allow-unpriced", "dry-run"], value: ["users", "goal", "seed", "target", "base-url", "budget", "concurrency"] }, "crowd");
      if (p.pos.length) throw new UsageError(`tripwire crowd takes options only (got "${p.pos[0]}"). Did you mean \`tripwire crowd compare\`?`);
      const json = !!p.bool.json;
      const users = numberOpt(p, "users", { min: 2, max: 50, int: true }) ?? cfg.crowd?.users ?? 8;
      const seed: number | string = p.val.seed === undefined ? core.freshSeed() : /^\d+$/.test(p.val.seed) ? Number(p.val.seed) : p.val.seed;
      const goal = core.resolveGoal(cfg, p.val.goal);
      const target = p.val.target ?? cfg.targets[0].url;
      const sides = [...(p.val["base-url"] ? [{ name: "base", url: p.val["base-url"] }] : []), { name: p.val["base-url"] ? "head" : "crowd", url: target }];
      for (const s of sides) { const r = checkUrl(s.url, cfg); if (!r.allowed) throw new Error(`BLOCKED: ${r.reason}`); }
      const models = core.resolveModels(cfg);
      const cat = core.loadCatalogue(root);
      const cards = core.deal(users, seed, cat);
      const est = core.estimate(cards.map((c) => ({ agents: sides.length, callsPerAgent: Math.round((c.persona.patience ?? 25) * 0.8), provider: models.cheap.provider, model: models.cheap.model, inputTokensPerCall: 14_000 })));
      const say2 = (m: string) => (json ? process.stderr : process.stdout).write(`${m}\n`);
      say2(`Crowd: ${users} users${sides.length > 1 ? " on each of base and head" : ""}, goal "${goal.name}"${goal.milestones.length ? ` (${goal.milestones.length} milestones)` : " (no milestones: reached = the user's own claim)"}, seed ${seed}, model ${models.cheap.provider}:${models.cheap.model}.`);
      say2(`Estimate: ${core.estimateLine(est)}`);
      if (p.bool["dry-run"]) return out(json ? { users, seed, goal, personas: cards.map((c) => c.persona.name), estimate: est } : cards.map((c, i) => `  user-${i + 1}  ${c.persona.name}`).join("\n"));
      await ensureModels({ ...models, lead: models.cheap, strong: models.cheap, reviewer: models.cheap });
      const results: { name: string; dir: string; crowd: import("@tripwire/core").CrowdResult; report: string }[] = [];
      for (const s of sides) {
        const team = new core.Team({
          root, cfg, target: s.url, kind: "crowd", models, meta: sides.length > 1 ? { crowdSide: s.name } : {},
          budgetUsd: numberOpt(p, "budget", { min: 0.01 }), concurrency: numberOpt(p, "concurrency", { min: 1, max: 16, int: true }),
          onEvent: (e) => { if (e.type === "crowd.user") say2(`  ${pad(e.agentId, 8)} ${pad(e.persona, 22)} ${pad(core.outcomeLabel(e.outcome as import("@tripwire/core").CrowdOutcome), 18)} ${e.where}`); },
        });
        say2(`${s.name === "crowd" ? "Run" : `${s.name[0].toUpperCase()}${s.name.slice(1)} build`}: ${rel(root, team.run.dir)} (${s.url})`);
        const stop = (sig: string) => { say2(`${sig}: stopping every user and browser`); void team.run.kill.kill(`stopped from the terminal (${sig})`); };
        process.once("SIGINT", stop); process.once("SIGTERM", stop);
        try { const r = await team.startCrowd({ users, goal: goal.name, seed, allowUnpriced: !!p.bool["allow-unpriced"] }); results.push({ name: s.name, dir: r.dir, crowd: r.crowd, report: r.report }); }
        finally { process.off("SIGINT", stop); process.off("SIGTERM", stop); }
        say2(`  ${core.crowdLine(results.at(-1)!.crowd)}`);
      }
      const head = results.at(-1)!;
      let comparison: import("@tripwire/core").CrowdComparison | undefined;
      if (results.length === 2) {
        comparison = core.compareCrowds(results[0].crowd, head.crowd, rel(root, results[0].dir));
        core.writeCrowd(head.dir, { ...head.crowd, comparison });
        await core.buildReport(head.dir, { clips: false, pdf: existsSync(join(head.dir, "report.pdf")) });
        say2(`Base ${comparison.base.reached} of ${comparison.base.users}, head ${comparison.head.reached} of ${comparison.head.users} (${comparison.delta > 0 ? "+" : ""}${comparison.delta}).${comparison.lost.length ? ` Lost: ${comparison.lost.join(", ")}.` : ""}${comparison.warning ? ` ${comparison.warning}` : ""}`);
      }
      if (json) return out({ run: rel(root, head.dir), seed, goal: goal.name, counts: head.crowd.counts, funnel: head.crowd.funnel, stuckAt: head.crowd.stuckAt.map((s) => ({ where: s.where, users: s.users.length })), ...(comparison ? { comparison } : {}), report: rel(root, head.report) });
      return out(rel(root, head.report));
    }
    case "collect": parseArgs(all, NO_OPTS, "collect"); return out(collect(root, currentRun(root)));
    case "pr": {
      const { prCommand } = await import("./pr.ts");
      return prCommand(root, cfg, all);
    }
    case "runs": {
      const p = parseArgs(all, { bool: ["json"], value: ["limit"] }, "runs");
      const runs = await listRuns(root, numberOpt(p, "limit", { min: 1, int: true }) ?? 20);
      if (p.bool.json) return out(runs);
      if (!runs.length) return out("No runs yet. Start one with `tripwire run`, or in Claude Code: \"Tripwire, test <url>\".");
      const sevText = (s: Record<string, number>) => Object.entries(s).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ") || "none";
      return out([
        `${pad("RUN", 20)} ${pad("KIND", 5)} ${pad("MODE", 11)} ${pad("VERDICT", 17)} ${pad("BUGS", 38)} ${pad("TICKETS", 8)} PR`,
        ...runs.map((r) => `${pad(r.id, 20)} ${pad(r.kind, 5)} ${pad(r.mode, 11)} ${pad(r.verdict ?? r.status, 17)} ${pad(sevText(r.severity), 38)} ${pad(r.tickets || "-", 8)} ${r.pr ?? ""}`.trimEnd()),
      ].join("\n"));
    }
    case "report": {
      const p = parseArgs(all, { bool: ["no-pdf", "no-clips", "force", "json"] }, "report");
      const dir = runFolder(root, p.pos[0]);
      const core = await import("@tripwire/core");
      say(`building the report for ${rel(root, dir)}...`);
      const r = await core.buildReport(dir, { pdf: !p.bool["no-pdf"], clips: !p.bool["no-clips"], force: p.bool.force, feedback: core.readFeedback(dir) });
      if (r.errors.length) process.exitCode = 1;
      if (p.bool.json) return out({ run: rel(root, dir), bugFiles: r.bugFiles, clips: r.clips.map((c) => c.file), skippedClips: r.skippedClips, html: r.html ? rel(root, r.html) : null, pdf: r.pdf ? { ...r.pdf, file: rel(root, r.pdf.file) } : null, errors: r.errors });
      return out([
        `bug files    ${r.bugFiles}`,
        `clips        ${r.clips.length}${r.skippedClips.length ? ` (${r.skippedClips.length} skipped)` : ""}`,
        ...r.skippedClips.map((s) => `  ${s.findingId}  ${s.reason}`),
        `report.html  ${r.html ? rel(root, r.html) : "not written"}`,
        `report.pdf   ${r.pdf ? `${rel(root, r.pdf.file)} (${r.pdf.pages} pages, ${r.pdf.links} links)` : p.bool["no-pdf"] ? "skipped (--no-pdf)" : "not written"}`,
        ...r.errors.map((e) => `problem      ${e}`),
      ].join("\n"));
    }
    case "pack": {
      const p = parseArgs(all, { bool: ["no-traces", "no-build"], value: ["out"] }, "pack");
      const dir = runFolder(root, p.pos[0]);
      const core = await import("@tripwire/core");
      const traces = !p.bool["no-traces"];
      // The pack carries report.pdf, so the report is brought up to date first (it reuses what is current).
      if (!p.bool["no-build"]) {
        say(`bringing the report up to date for ${rel(root, dir)}...`);
        const b = await core.buildReport(dir, { pdf: true, feedback: core.readFeedback(dir) });
        for (const e of b.errors) say(`problem: ${e}`);
      }
      const file = p.val.out ? resolve(p.val.out) : join(dir, core.packName(dir, traces));
      const pk = core.buildHandoffPack(dir, { out: file, traces });
      return out([
        `pack         ${rel(root, pk.file)} (${(pk.bytes / 1e6).toFixed(1)} MB, ${pk.files} files)`,
        `bugs         ${pk.bugs}`,
        `traces       ${traces ? `${pk.traces} included. They record every page, including test-account logins: share them only with people who may see those.` : "left out (--no-traces)"}`,
      ].join("\n"));
    }
    case "jira": {
      const core = await import("@tripwire/core");
      if (sub === "check") {
        const p = parseArgs(rest, { bool: ["json"] }, "jira check");
        const c = await core.checkJira(core.resolveJira(cfg, process.env));
        if (!c.ok) process.exitCode = 1;
        if (p.bool.json) return out(c);
        const src = (k: string) => (c.sources[k] ? `  (from ${c.sources[k]})` : "");
        return out([
          `site         ${c.site || "not set"}${src("site")}`,
          `account      ${c.account ?? "not checked"}${src("email")}`,
          `project      ${c.project ? `${c.project.key} ${c.project.name}` : "not found"}${src("project")}`,
          `issue type   ${c.issueType}${c.project ? ` (${c.project.issueTypes.includes(c.issueType) ? "exists" : "missing"}; project has ${c.project.issueTypes.join(", ")})` : ""}`,
          ...(c.priorities.length ? [`priorities   ${c.priorities.map((x) => `${x.severity} → ${x.priority}${x.exists ? "" : " (missing)"}`).join(", ")}`] : []),
          ...c.problems.map((x) => `problem      ${x}`),
          c.ok ? "Ready: `tripwire jira push --dry-run` shows what would be filed." : "Not ready yet. Fix the problems above (keys go in .env, the project in tripwire.config.ts).",
        ].join("\n"));
      }
      if (sub === "push") {
        const p = parseArgs(rest, PUSH_SPEC, "jira push");
        if (p.val.to && p.val.to !== "jira") throw new UsageError("tripwire jira push always files to Jira. For another tracker use `tripwire tickets push --to mcp:NAME`.");
        return pushCommand(root, cfg, p, "jira");
      }
      return badSub("jira", sub, ["check", "push"]);
    }
    case "tickets": {
      if (sub !== "push") return badSub("tickets", sub, ["push"]);
      const p = parseArgs(rest, PUSH_SPEC, "tickets push");
      return pushCommand(root, cfg, p, toTarget(p));
    }
    case "mcp": {
      const core = await import("@tripwire/core");
      const servers = core.mcpServers(cfg);
      if (sub === "list") {
        const p = parseArgs(rest, { bool: ["json"] }, "mcp list");
        const rows = Object.entries(servers).map(([name, s]) => ({
          name, runs: core.describeServer(s), problem: core.checkServerConfig(name, s),
          tickets: s.tickets?.create?.tool ? { create: s.tickets.create.tool, search: s.tickets.search?.tool ?? null } : null,
          notify: s.notify?.tool ? { tool: s.notify.tool, onFinish: !!s.notify.onFinish } : null,
        }));
        if (p.bool.json) return out(rows);
        if (!rows.length) return out("No MCP servers yet. Add them under mcp.servers in tripwire.config.ts (see `tripwire mcp --help`).");
        return out(rows.map((r) => [
          `${r.name}`,
          `  runs     ${r.runs}`,
          `  tickets  ${r.tickets ? `${r.tickets.create}${r.tickets.search ? `, found again with ${r.tickets.search}` : ", no search tool (the ledger alone stops duplicates)"}` : "not set up"}`,
          `  notify   ${r.notify ? `${r.notify.tool}${r.notify.onFinish ? ", after every App mode run" : ", on request"}` : "not set up"}`,
          ...(r.problem ? [`  problem  ${r.problem}`] : []),
        ].join("\n")).join("\n\n"));
      }
      if (sub === "tools") {
        const p = parseArgs(rest, { bool: ["json"] }, "mcp tools");
        const name = p.pos[0];
        if (!name) throw new UsageError("tripwire mcp tools NAME (one of the servers in `tripwire mcp list`)");
        const server = servers[name];
        if (!server) { const hint = nearest(name, Object.keys(servers)); throw new UsageError(`No MCP server "${name}" in tripwire.config.ts.${hint ? ` Did you mean ${hint}?` : ""}`); }
        const problem = core.checkServerConfig(name, server);
        if (problem) throw new Error(`MCP server "${name}": ${problem}`);
        say(`starting ${name}: ${core.describeServer(server)}`);
        const tools = await core.withMcp(name, server, (c) => c.tools(), { root });
        const suggest = core.suggestMapping(tools, server);
        if (p.bool.json) return out({ server: name, tools, suggest });
        return out([
          `${name}: ${tools.length} tool${tools.length === 1 ? "" : "s"}`,
          ...tools.map((t) => `  ${pad(t.name, 28)} ${(t.description ?? "").split("\n")[0].slice(0, 90)}`),
          ...(Object.keys(suggest).length ? ["", "Suggested mapping for tripwire.config.ts (fill in anything left empty):", JSON.stringify({
            tickets: suggest.create ? { create: { tool: suggest.create.tool, args: suggest.create.args }, ...(suggest.search ? { search: { tool: suggest.search.tool, args: suggest.search.args } } : {}) } : undefined,
            notify: suggest.notify ? { tool: suggest.notify.tool, args: suggest.notify.args } : undefined,
          }, null, 2)] : []),
          ...Object.entries(suggest).filter(([, s]) => s && s.needs.length).map(([k, s]) => `  ${k}: ${s!.tool} also needs ${s!.needs.join(", ")}`),
        ].join("\n"));
      }
      if (sub === "serve") {
        parseArgs(rest, NO_OPTS, "mcp serve");
        // Tripwire as a connector: serves its checks over stdio until the client disconnects. Nothing is printed to stdout.
        await core.serveConnector(root, cfg, VERSION);
        return;
      }
      if (sub === "config") {
        parseArgs(rest, NO_OPTS, "mcp config");
        const { fileURLToPath } = await import("node:url");
        return out(core.connectorConfig(root, fileURLToPath(import.meta.url)));
      }
      return badSub("mcp", sub, ["list", "tools", "serve", "config"]);
    }
    case "notify": {
      const core = await import("@tripwire/core");
      const p = parseArgs(all, { bool: ["json"], value: ["to"] }, "notify");
      const servers = core.mcpServers(cfg);
      const withNotify = Object.keys(servers).filter((n) => servers[n].notify?.tool);
      let to = p.val.to;
      if (!to) {
        if (withNotify.length !== 1) throw new UsageError(withNotify.length ? `Say which server posts it: --to ${withNotify.map((n) => `mcp:${n}`).join(" or --to ")}.` : "No MCP server has a notify mapping yet. Add one under mcp.servers in tripwire.config.ts.");
        to = `mcp:${withNotify[0]}`;
      }
      if (!/^mcp:[a-z0-9][a-z0-9_-]*$/i.test(to)) throw new UsageError(`--to is mcp:NAME (got "${to}"). Jira takes tickets, not summaries.`);
      const name = to.slice(4);
      if (!servers[name]) { const hint = nearest(name, Object.keys(servers)); throw new UsageError(`No MCP server "${name}" in tripwire.config.ts.${hint ? ` Did you mean ${hint}?` : ""}`); }
      const dir = runFolder(root, p.pos[0]);
      const r = await core.notifyRun(dir, name, servers[name], root);
      if (p.bool.json) return out(r);
      return out([`posted with ${name}.${r.tool}:`, ...r.text.split("\n").map((l) => `  ${l}`), ...(r.result ? [`server said: ${r.result.split("\n")[0]}`] : [])].join("\n"));
    }
    case "a11y":
    case "layout": {
      const p = parseArgs(all, { value: ["viewport", "do", "label"] }, cmd);
      if (!p.pos[0]) throw new UsageError(`tripwire ${cmd} URL [--viewport 375x812] [--do "..."] [--label name]`);
      let dir: string | undefined;
      try { dir = currentRun(root); } catch {}
      const fn = cmd === "a11y" ? a11y : layout;
      return out(await fn(root, cfg, p.pos[0], { viewport: p.val.viewport, steps: p.val.do, label: p.val.label, out: dir }));
    }
    case "lang": {
      const p = parseArgs(all, { value: ["lang", "compare", "viewport", "do", "label"] }, "lang");
      if (!p.pos[0] || !p.val.lang) throw new UsageError("tripwire lang URL --lang si|ta [--compare <english url>] [--viewport 390x844] [--do \"...\"] [--label name]");
      let dir: string | undefined;
      try { dir = currentRun(root); } catch {}
      return out(await lang(root, cfg, p.pos[0], { lang: p.val.lang, compare: p.val.compare, viewport: p.val.viewport, steps: p.val.do, label: p.val.label, out: dir }));
    }
    case "browsers": {
      const core = await import("@tripwire/core");
      if (sub === "install") {
        const p = parseArgs(rest, { bool: ["dry-run"] }, "browsers install");
        const names = p.pos.length ? p.pos : core.ENGINES.filter((e) => e !== "chromium");
        const bad = names.filter((n) => !(core.ENGINES as string[]).includes(n));
        if (bad.length) throw new UsageError(`Unknown engine: ${bad.join(", ")}. Use ${core.ENGINES.join(", ")}.`);
        const code = await core.installBrowsers(names, p.bool["dry-run"] ? ["--dry-run"] : []);
        if (code !== 0) process.exitCode = code;
        return;
      }
      if (sub !== undefined) return badSub("browsers", sub, ["install"]);
      const engines = await core.browserEngines();
      const missing = core.ENGINES.filter((e) => !engines[e]);
      return out({ engines, ...(missing.length ? { add: core.installHint(missing) } : {}) });
    }
    case "http": {
      const p = parseArgs(all, { value: ["body", "save", "session"], list: ["header"] }, "http");
      const [method, url] = p.pos;
      if (!method || !url) throw new UsageError('tripwire http METHOD URL [--body JSON] [--header "k: v"]... [--save label] [--session NAME]');
      let dir: string | undefined;
      try { dir = currentRun(root); } catch {}
      return out(await http(root, cfg, method, url, { body: p.val.body, headers: p.list.header, save: p.val.save, out: dir, session: p.val.session }));
    }
    case "crawl": {
      const p = parseArgs(all, { value: ["depth", "max", "cookie"] }, "crawl");
      if (!p.pos[0]) throw new UsageError("tripwire crawl URL [--depth 2] [--max 60]");
      return out(await crawl(root, cfg, p.pos[0], numberOpt(p, "depth", { min: 0, max: 6, int: true }) ?? 2, numberOpt(p, "max", { min: 1, max: 500, int: true }) ?? 60, p.val.cookie));
    }
    case "lighthouse": {
      const p = parseArgs(all, { bool: ["desktop"], value: ["label"] }, "lighthouse");
      if (!p.pos[0]) throw new UsageError("tripwire lighthouse URL [--desktop] [--label name]");
      const { Guard, lighthouseAudit } = await import("@tripwire/core");
      let dir: string | undefined;
      try { dir = currentRun(root); } catch {}
      return out(await lighthouseAudit({ guard: new Guard(cfg) }, p.pos[0], { formFactor: p.bool.desktop ? "desktop" : "mobile", outDir: dir, label: p.val.label }));
    }
    case "net": {
      const p = parseArgs(all, { value: ["profile", "viewport", "label"] }, "net");
      if (!p.pos[0]) throw new UsageError("tripwire net URL [--profile slow-3g|fast-3g|high-latency|offline]");
      const profile = choiceOpt(p, "profile", ["slow-3g", "fast-3g", "high-latency", "offline"] as const, "slow-3g")!;
      return out(await netLoad(root, cfg, p.pos[0], profile, p.val.viewport ?? "1440x900", p.val.label));
    }
    case "providers": {
      const core = await import("@tripwire/core");
      if (sub !== undefined && sub !== "check" && !sub.startsWith("--")) return badSub("providers", sub, ["check"]);
      const p = parseArgs(sub === "check" ? rest : all, { value: ["provider", "model"] }, sub === "check" ? "providers check" : "providers");
      const ids = p.val.provider ? [p.val.provider as import("@tripwire/core").ProviderId] : core.configuredProviders();
      if (p.val.provider && !(p.val.provider in core.DEFAULT_MODELS)) { const hint = nearest(p.val.provider, Object.keys(core.DEFAULT_MODELS)); throw new UsageError(`Unknown provider ${p.val.provider}. Use ${Object.keys(core.DEFAULT_MODELS).join(", ")}.${hint ? ` Did you mean ${hint}?` : ""}`); }
      if (sub !== "check") return out(ids.map((id) => ({ provider: id, defaultModels: core.DEFAULT_MODELS[id] })));
      const results = [];
      for (const id of ids) {
        const model = p.val.model ?? cfg.models?.[`${id}.cheap`] ?? core.DEFAULT_MODELS[id].cheap;
        say(`checking ${id} (${model})...`);
        results.push(await core.checkProvider(core.createProvider({ provider: id, model })));
      }
      out(results);
      if (results.some((r) => !r.toolCall.ok || !r.structured.ok)) process.exitCode = 1;
      return;
    }
  }
  out(COMMAND_HELP[cmd] ?? OVERVIEW);
  process.exitCode = 1;
}

main().catch((e) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(msg);
  // 2 means the allowlist said no, so CI can tell "blocked" from "broken".
  // The guard is a safety hook: if it breaks it must block (2), never wave the call through.
  process.exit(/^BLOCKED\b/.test(msg) || process.argv[2] === "guard" ? 2 : 1);
});
