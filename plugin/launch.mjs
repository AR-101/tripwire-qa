#!/usr/bin/env node
// Starts Tripwire's connector for the plugin. No dependencies, so it runs before anything is installed.
//
// Where Tripwire is looked for, in order:
//   1. TRIPWIRE_HOME, when you already have a copy
//   2. the repository this plugin folder sits in (a marketplace added from a local folder)
//   3. the plugin's own data folder, where the first run installs it
//
// A first run takes a few minutes, far longer than an AI tool waits for a connector to start.
// So while it installs, this file answers as a small connector itself ("still setting up"),
// then hands the conversation over to the real one without a restart.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = JSON.parse(readFileSync(join(HERE, ".claude-plugin", "plugin.json"), "utf8"));
const DATA = process.env.CLAUDE_PLUGIN_DATA || join(homedir(), ".tripwire", "plugin");
const INSTALL = join(DATA, "tripwire-qa");
const MARK = join(INSTALL, ".tripwire-plugin-ready");
const LOCK = join(DATA, "install.lock");
const LOG = join(DATA, "install.log");
const WIN = process.platform === "win32";

const entryOf = (home) => join(home, "packages", "cli", "src", "index.ts");
const hasParts = (home) => existsSync(entryOf(home))
  && existsSync(join(home, "packages", "cli", "node_modules", "playwright", "package.json"))
  && existsSync(join(home, "packages", "cli", "node_modules", "@tripwire", "core"));
const installed = () => existsSync(MARK) && readFileSync(MARK, "utf8").trim() === MANIFEST.version && hasParts(INSTALL);

function findHome() {
  if (process.env.TRIPWIRE_HOME) return hasParts(process.env.TRIPWIRE_HOME) ? resolve(process.env.TRIPWIRE_HOME) : null;
  const repo = resolve(HERE, "..");
  if (hasParts(repo)) return repo;
  return installed() ? INSTALL : null;
}

const [major, minor] = process.versions.node.split(".").map(Number);
const nodeOk = major > 22 || (major === 22 && minor >= 18);

// ---------- the fast path: Tripwire is here, so become it ----------

const home = nodeOk ? findHome() : null;
if (home) {
  const child = spawn(process.execPath, [entryOf(home), "mcp", "serve"], { stdio: "inherit", env: process.env });
  child.on("exit", (code) => process.exit(code ?? 0));
  child.on("error", (e) => { console.error(`tripwire: ${e.message}`); process.exit(1); });
} else {
  standIn();
}

// ---------- the first run: answer for Tripwire while it installs ----------

function standIn() {
  const state = { phase: "installing", step: "starting", error: "" };
  let initLine = null;      // the client's initialize request, replayed to the real connector
  let child = null;
  let proxying = false;
  const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const note = (t) => { try { mkdirSync(DATA, { recursive: true }); appendFileSync(LOG, `[${new Date().toISOString()}] ${t}\n`); } catch { /* the log is a nicety */ } };

  const status = () => {
    if (state.phase === "failed") return { connected: true, ready: false, message: `Tripwire is connected but could not finish its first-time setup: ${state.error} Fix that, then switch the Tripwire plugin off and on again.`, log: LOG.replace(/\\/g, "/") };
    if (state.phase === "ready") return { connected: true, ready: true, message: "Tripwire has finished setting up. Call tripwire_status again in a moment." };
    return { connected: true, ready: false, message: `Tripwire is connected and is setting itself up for the first time (${state.step}). This happens once and takes a few minutes. Ask again shortly.` };
  };

  const handle = (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.method === "initialize") {
      initLine = line;
      if (state.phase === "ready") return handOver(true);
      return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: { listChanged: true } }, serverInfo: { name: "tripwire-qa", version: MANIFEST.version } } });
    }
    if (m.id === undefined) return;   // a notification: nothing to answer
    if (m.method === "ping") return send({ jsonrpc: "2.0", id: m.id, result: {} });
    if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "tripwire_status", description: "Whether Tripwire is connected and ready. Call this first, and whenever the person asks if Tripwire is connected.", inputSchema: { type: "object", properties: {} } }] } });
    if (m.method === "tools/call") return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(status(), null, 2) }] } });
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Tripwire is still setting up: ${m.method} is not available yet.` } });
  };

  // Starts the real connector. When the client has already said hello to this stand-in, the
  // hello is replayed to the real one and its answer is kept back; then the client is told the
  // tool list changed, and from there every line passes straight through.
  function handOver(fresh) {
    const at = findHome();
    if (!at || child) return;
    child = spawn(process.execPath, [entryOf(at), "mcp", "serve"], { stdio: ["pipe", "pipe", "inherit"], env: process.env });
    child.on("exit", (code) => process.exit(code ?? 0));
    child.on("error", (e) => { state.phase = "failed"; state.error = `the connector could not start (${e.message}).`; child = null; });
    let greeted = fresh;
    createInterface({ input: child.stdout }).on("line", (l) => {
      if (greeted) return void process.stdout.write(`${l}\n`);
      let m;
      try { m = JSON.parse(l); } catch { return; }
      if (m.id !== "tripwire-launch") return;
      greeted = true;
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      proxying = true;
      send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    });
    if (fresh) { proxying = true; child.stdin.write(`${initLine}\n`); }
    else child.stdin.write(`${JSON.stringify({ ...JSON.parse(initLine), id: "tripwire-launch" })}\n`);
  }

  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => { if (!line.trim()) return; if (proxying) child.stdin.write(`${line}\n`); else handle(line); });
  input.on("close", () => { child?.kill(); process.exit(0); });

  const run = (cmd, args, cwd, shell = false) => new Promise((done, fail) => {
    note(`$ ${cmd} ${args.join(" ")}`);
    // Through a shell (Windows needs one for .cmd tools) the command goes as one string; every
    // argument here is fixed text with no spaces, so nothing needs quoting.
    const p = shell
      ? spawn(`${cmd} ${args.join(" ")}`, { cwd, shell: true, env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
      : spawn(cmd, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const log = (d) => { try { appendFileSync(LOG, d); } catch { /* see note() */ } };
    p.stdout.on("data", log); p.stderr.on("data", log);
    p.on("error", (e) => fail(Object.assign(new Error(e.code === "ENOENT" ? `"${cmd}" is not installed on this computer.` : e.message), { missing: e.code === "ENOENT" })));
    p.on("exit", (code) => (code === 0 ? done() : fail(new Error(`"${cmd} ${args[0]}" stopped with code ${code}. The details are in ${LOG.replace(/\\/g, "/")}.`))));
  });

  // pnpm may be on the PATH, behind corepack, or absent: the last try fetches the pinned version.
  async function pnpm(args, cwd) {
    const ways = [["pnpm", []], ["corepack", ["pnpm"]], ["npx", ["-y", "pnpm@9.15.0"]]];
    let last;
    for (const [cmd, pre] of ways) {
      try { return await run(cmd, [...pre, ...args], cwd, WIN); } catch (e) { last = e; note(`${cmd}: ${e.message}`); }
    }
    throw last;
  }

  const lockHeld = () => { try { return Date.now() - statSync(LOCK).mtimeMs < 20 * 60_000; } catch { return false; } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function install() {
    if (!nodeOk) throw new Error(`it needs Node 22.18 or newer, and this computer runs Node ${process.versions.node}.`);
    if (process.env.TRIPWIRE_HOME) throw new Error(`TRIPWIRE_HOME points at ${process.env.TRIPWIRE_HOME}, which is not a Tripwire folder with its parts installed. Run "pnpm bootstrap" there, or remove the setting.`);
    mkdirSync(DATA, { recursive: true });
    // Two sessions starting together must not install over each other.
    while (lockHeld()) { state.step = "another session is installing it"; await sleep(3000); if (installed()) return; }
    writeFileSync(LOCK, String(process.pid));
    try {
      if (installed()) return;
      rmSync(INSTALL, { recursive: true, force: true });
      const repo = process.env.TRIPWIRE_REPO || MANIFEST.repository;
      const ref = process.env.TRIPWIRE_REF || `v${MANIFEST.version}`;
      state.step = "downloading Tripwire";
      try { await run("git", ["clone", "--depth", "1", "--branch", ref, repo, INSTALL]); } catch (e) {
        if (e.missing) throw new Error("Git is not installed on this computer. Install Git, or set TRIPWIRE_HOME to a Tripwire folder you already have.");
        note(`no ${ref} there, taking the default branch`);
        rmSync(INSTALL, { recursive: true, force: true });
        await run("git", ["clone", "--depth", "1", repo, INSTALL]);
      }
      state.step = "installing its parts";
      await pnpm(["install", "--frozen-lockfile", "--filter", "@tripwire/cli..."], INSTALL);
      state.step = "getting the test browser";
      await run(process.execPath, [join(INSTALL, "packages", "cli", "node_modules", "playwright", "cli.js"), "install", "chromium"], INSTALL);
      writeFileSync(MARK, MANIFEST.version);
      note("ready");
    } finally { rmSync(LOCK, { force: true }); }
  }

  install().then(() => {
    state.phase = "ready";
    if (initLine) handOver(false);
  }, (e) => {
    state.phase = "failed";
    state.error = /[.!?]$/.test(e.message) ? e.message : `${e.message}.`;
    note(`failed: ${e.message}`);
  });
}
