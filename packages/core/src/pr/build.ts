// A testable build for each side of a PR: the head (the change) and the base (main before it).
// Order of preference: a URL someone gave, a preview deployment, a local build from a git
// worktree. Local builds run the config's install, start and seed commands with {port} filled
// in and PORT set, side by side on local.prPorts. Every URL must already be an allowed target.
// Process ids and worktrees go in pr-builds.json, so whoever finishes the run (maybe another
// process, in Claude Code mode) can stop the whole process tree and remove the worktrees.
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { checkUrl, type TripwireConfig } from "../config.ts";
import { git, checkRef } from "./git.ts";

export type Role = "head" | "base";
export interface BuildSide {
  role: Role; ref: string; sha: string; url: string;
  source: "given" | "preview" | "local";
  /** Folder the app ran from (a worktree Tripwire made, or the checkout itself in CI). */
  dir?: string; worktree?: boolean;
  /** The start command's process; its whole tree is stopped at the end. */
  pid?: number; port?: number;
  /** Command output, relative to the run folder. */
  log?: string;
  stoppedAt?: string;
}
export interface PrBuilds { repo: string; sides: BuildSide[] }

export class BuildError extends Error {}

/** Environment for the app under test: Tripwire's own keys and tokens stay out of it. */
export function buildEnv(port?: number, base: NodeJS.ProcessEnv = process.env) {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(base)) {
    if (/^(ANTHROPIC|OPENAI|GOOGLE|GEMINI|XAI|GROK|OLLAMA)_|^(GITHUB_TOKEN|GH_TOKEN|TRIPWIRE_TEST_ACCOUNTS|ACTIONS_RUNTIME_TOKEN|ACTIONS_ID_TOKEN_REQUEST_TOKEN)$|(_API_KEY|_SECRET|_TOKEN|PASSWORD)$/i.test(k)) continue;
    env[k] = v;
  }
  if (port) env.PORT = String(port);
  return env as NodeJS.ProcessEnv;
}

export const fill = (cmd: string, port?: number) => (port ? cmd.replaceAll("{port}", String(port)) : cmd);

/** The allowed URL for a local port (whatever host the targets list uses), or a clear fix. */
export function localUrl(cfg: TripwireConfig, port: number) {
  const t = cfg.targets.find((x) => { try { const u = new URL(x.url); return Number(u.port || (u.protocol === "https:" ? 443 : 80)) === port && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname); } catch { return false; } });
  if (!t) throw new BuildError(`No allowed target on port ${port}. Add { url: "http://127.0.0.1:${port}", env: "preview" } to targets in tripwire.config.ts, so Tripwire may open the PR build.`);
  return new URL(t.url).origin;
}

/** Head and base ports: local.prPorts, else [port, port + 1]. */
export function prPorts(cfg: TripwireConfig): [number, number] {
  const p = cfg.local?.prPorts;
  if (p?.length === 2) return [p[0], p[1]];
  const port = cfg.local?.port ?? 3000;
  return [port, port + 1];
}

export function portInUse(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((done) => {
    const s = connect({ port, host });
    s.once("connect", () => { s.destroy(); done(true); });
    s.once("error", () => done(false));
    s.setTimeout(1500, () => { s.destroy(); done(false); });
  });
}

/** Runs one config command to the end (install, seed). Output is appended to the side's log. */
export function runCommand(cmd: string, cwd: string, env: NodeJS.ProcessEnv, logFile: string, timeoutMs = 15 * 60_000): Promise<void> {
  return new Promise((done, fail) => {
    const fd = openSync(logFile, "a");
    const child = spawn(cmd, { cwd, env, shell: true, windowsHide: true, stdio: ["ignore", fd, fd] });
    const timer = setTimeout(() => { stopTree(child.pid); fail(new BuildError(`"${cmd}" took longer than ${Math.round(timeoutMs / 1000)}s`)); }, timeoutMs);
    child.once("error", (e) => { clearTimeout(timer); closeSync(fd); fail(new BuildError(`"${cmd}" could not start: ${e.message}`)); });
    child.once("exit", (code) => {
      clearTimeout(timer); closeSync(fd);
      code === 0 ? done() : fail(new BuildError(`"${cmd}" exited with code ${code}. Last output:\n${tail(logFile)}`));
    });
  });
}

/** Starts the app and leaves it running after this process exits (Claude Code mode stops it later). */
export function startServer(cmd: string, cwd: string, env: NodeJS.ProcessEnv, logFile: string): ChildProcess {
  const fd = openSync(logFile, "a");
  const child = spawn(cmd, { cwd, env, shell: true, windowsHide: true, detached: true, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  child.unref();
  return child;
}

export function tail(file: string, lines = 12) {
  try { return readFileSync(file, "utf8").trim().split("\n").slice(-lines).join("\n"); } catch { return "(no output)"; }
}

/** Waits until the URL answers with anything below 500, or the process dies, or time runs out. */
export async function waitForUrl(url: string, timeoutSec = 60, child?: ChildProcess, logFile?: string) {
  const until = Date.now() + timeoutSec * 1000;
  let last = "";
  while (Date.now() < until) {
    if (child && child.exitCode !== null) throw new BuildError(`The app stopped before it answered (exit code ${child.exitCode}).${logFile ? ` Last output:\n${tail(logFile)}` : ""}`);
    try {
      const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(3000) });
      if (r.status < 500) return r.status;
      last = `HTTP ${r.status}`;
    } catch (e) { last = (e as Error).message; }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new BuildError(`${url} did not answer within ${timeoutSec}s (${last || "no response"}).${logFile ? ` Last output:\n${tail(logFile)}` : ""}`);
}

/** Stops a process and everything it started. */
export function stopTree(pid?: number): Promise<void> {
  if (!pid) return Promise.resolve();
  return new Promise((done) => {
    if (process.platform === "win32") {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => done());
      return;
    }
    try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch {} }
    setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch {} done(); }, 1500);
  });
}

export const worktreesDir = (root: string) => join(root, ".tripwire", "worktrees");

export async function addWorktree(repo: string, dir: string, sha: string) {
  if (existsSync(dir)) await removeWorktree(repo, dir);
  mkdirSync(join(dir, ".."), { recursive: true });
  await git(repo, ["worktree", "add", "--detach", "--force", resolve(dir), checkRef(sha)]);
}

export async function removeWorktree(repo: string, dir: string) {
  await git(repo, ["worktree", "remove", "--force", resolve(dir)], { allowFail: true });
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  await git(repo, ["worktree", "prune"], { allowFail: true });
}

const buildsFile = (runDir: string) => join(runDir, "pr-builds.json");
export function readBuilds(runDir: string): PrBuilds | null {
  try { return JSON.parse(readFileSync(buildsFile(runDir), "utf8")) as PrBuilds; } catch { return null; }
}
export function saveBuilds(runDir: string, b: PrBuilds) { writeFileSync(buildsFile(runDir), JSON.stringify(b, null, 2)); }

export interface LocalBuildInput {
  root: string; repo: string; runDir: string; runId: string; cfg: TripwireConfig;
  role: Role; ref: string; sha: string; port: number;
  /** Use this folder as it is (the CI checkout of the head) instead of a new worktree. */
  checkout?: string;
  onStep?: (msg: string) => void;
}

/** Worktree (or checkout), install, start, wait, seed. The side is saved before the app starts. */
export async function localBuild(i: LocalBuildInput, record: (side: BuildSide) => void): Promise<BuildSide> {
  const local = i.cfg.local;
  if (!local?.start) throw new BuildError("tripwire.config.ts has no local.start, so Tripwire cannot run this branch. Add local.start (and local.install if it needs one), or a preview provider.");
  const url = localUrl(i.cfg, i.port);
  if (await portInUse(i.port)) throw new BuildError(`Port ${i.port} is already in use, so the ${i.role} build cannot start there. Stop whatever runs on it or change local.prPorts.`);
  mkdirSync(join(i.runDir, "builds"), { recursive: true });
  const log = join("builds", `${i.role}.log`);
  const logFile = join(i.runDir, log);
  writeFileSync(logFile, "");
  const dir = i.checkout ?? join(worktreesDir(i.root), `${i.runId}-${i.role}`);
  const side: BuildSide = { role: i.role, ref: i.ref, sha: i.sha, url, source: "local", dir, worktree: !i.checkout, port: i.port, log };
  record(side);
  if (!i.checkout) { i.onStep?.(`${i.role}: checking out ${i.ref} (${i.sha.slice(0, 7)})`); await addWorktree(i.repo, dir, i.sha); }
  const env = buildEnv(i.port);
  if (local.install) { i.onStep?.(`${i.role}: ${fill(local.install, i.port)}`); await runCommand(fill(local.install, i.port), dir, env, logFile); }
  i.onStep?.(`${i.role}: ${fill(local.start, i.port)} on port ${i.port}`);
  const child = startServer(fill(local.start, i.port), dir, env, logFile);
  side.pid = child.pid;
  record(side);
  await waitForUrl(url + (local.readyPath ?? "/"), local.startTimeoutSec ?? 90, child, logFile);
  if (local.seed) { i.onStep?.(`${i.role}: seeding`); await runCommand(fill(local.seed, i.port), dir, env, logFile, 120_000); }
  return side;
}

export interface PrepareBuildsInput {
  root: string; repo: string; runDir: string; runId: string; cfg: TripwireConfig;
  head: { ref: string; sha: string }; base: { ref: string; sha: string };
  headUrl?: string; baseUrl?: string;
  /** In CI the checkout is the head; build it in place. */
  headCheckout?: string;
  /** Finds a preview deployment URL for a commit (from @tripwire/github). Called until it returns one or waitSec runs out. */
  findPreview?: (sha: string, ref: string) => Promise<string | null>;
  onStep?: (msg: string) => void;
}

function allowed(cfg: TripwireConfig, url: string, what: string) {
  const r = checkUrl(url, cfg);
  if (!r.allowed) throw new BuildError(`The ${what} (${url}) is not an allowed target: ${r.reason} Add it to targets in tripwire.config.ts (a preview target can use one * in its first host label).`);
  return new URL(url).origin;
}

async function waitForPreview(i: PrepareBuildsInput, sha: string, ref: string) {
  const until = Date.now() + (i.cfg.preview?.waitSec ?? 600) * 1000;
  for (;;) {
    const url = await i.findPreview!(sha, ref).catch(() => null);
    if (url) return url;
    if (Date.now() > until) return null;
    i.onStep?.(`waiting for the ${ref} preview deployment`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

/** Gets a URL for the head and, when it can, for the base. Cleans up everything if any step fails. */
export async function prepareBuilds(i: PrepareBuildsInput): Promise<PrBuilds> {
  const builds: PrBuilds = { repo: i.repo, sides: [] };
  const record = (side: BuildSide) => { builds.sides = [...builds.sides.filter((s) => s.role !== side.role), side]; saveBuilds(i.runDir, builds); };
  const [headPort, basePort] = prPorts(i.cfg);
  try {
    // Head
    if (i.headUrl) record({ role: "head", ...i.head, url: allowed(i.cfg, i.headUrl, "head URL"), source: "given" });
    else if (i.cfg.preview?.provider && i.findPreview) {
      const url = await waitForPreview(i, i.head.sha, i.head.ref);
      if (url) record({ role: "head", ...i.head, url: allowed(i.cfg, url, "preview deployment"), source: "preview" });
      else if (i.cfg.local?.start) await localBuild({ ...i, role: "head", ...i.head, port: headPort, checkout: i.headCheckout }, record);
      else throw new BuildError(`No preview deployment for ${i.head.ref} appeared within ${i.cfg.preview?.waitSec ?? 600}s, and there is no local.start to build it.`);
    } else await localBuild({ ...i, role: "head", ...i.head, port: headPort, checkout: i.headCheckout }, record);
    // Base: for checking whether a bug was already there. Optional: without it, every bug counts as new.
    if (i.baseUrl) record({ role: "base", ...i.base, url: allowed(i.cfg, i.baseUrl, "base URL"), source: "given" });
    else if (i.cfg.local?.start && !(i.cfg.preview?.provider && builds.sides[0]?.source === "preview")) {
      await localBuild({ ...i, role: "base", ...i.base, port: basePort }, record);
    } else {
      const staging = i.cfg.targets.find((t) => t.env === "staging" && !t.url.includes("*"));
      if (staging) record({ role: "base", ...i.base, url: new URL(staging.url).origin, source: "given" });
    }
    return builds;
  } catch (e) {
    await stopBuilds(i.runDir);
    throw e;
  }
}

/** Stops every app a PR run started and removes its worktrees. Safe to call twice. */
export async function stopBuilds(runDir: string) {
  const b = readBuilds(runDir);
  if (!b) return { stopped: 0, removed: 0 };
  let stopped = 0, removed = 0;
  for (const s of b.sides) {
    if (s.stoppedAt) continue;
    if (s.pid) { await stopTree(s.pid); stopped++; }
    if (s.worktree && s.dir) { await removeWorktree(b.repo, s.dir); removed++; }
    s.stoppedAt = new Date().toISOString();
  }
  saveBuilds(runDir, b);
  return { stopped, removed };
}
