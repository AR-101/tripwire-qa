// 0security (github.com/0sec-labs/0security, MIT or Apache-2.0) as an optional security engine.
// Tripwire never downloads or bundles it: the person installs it, the way they install Maven, and
// Tripwire finds it and runs the checks that need no AI model:
//   - the AI tool config check (sbom agent-config), when the installed version has it
//   - model files that run code when loaded (sbom scan-models), when the project has any
//   - known advisories in dependencies (sbom generate, then sbom check), only when asked, because
//     it sends package names and versions to the public OSV database
// It runs with no keys in its environment, no usage reporting and no update check, and with
// ZERO_ENTERPRISE on whenever nothing is meant to leave the computer.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";
import { createWriteStream, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { PASS_ENV } from "../engines.ts";

export const ZEROSEC_TESTED = "0.45.0";
const WIN = process.platform === "win32";
const NAMES = WIN ? ["0security.exe", "0security-windows-x64.exe"] : ["0security", "0security-linux-x64", "0security-linux-arm64", "0security-darwin-arm64"];

export interface ZeroSec { bin: string; version: string; checks: string[] }

const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Where 0security is: TRIPWIRE_0SECURITY, then the PATH, then ~/.tripwire/tools/0security/<version>/. */
export function findZeroSec(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.TRIPWIRE_0SECURITY) return isFile(env.TRIPWIRE_0SECURITY) ? env.TRIPWIRE_0SECURITY : undefined;
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean)) for (const n of NAMES) if (isFile(join(dir, n))) return join(dir, n);
  const base = join(homedir(), ".tripwire", "tools", "0security");
  let versions: string[] = [];
  try { versions = readdirSync(base).filter((d) => /^v?\d/.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })); } catch { return undefined; }
  for (const v of versions) for (const n of NAMES) if (isFile(join(base, v, n))) return join(base, v, n);
  return undefined;
}

/** The environment 0security runs in: no keys, no reporting, and no network unless allowed. */
export function zeroEnv(network: boolean): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  Object.assign(env, { ZERO_NO_TELEMETRY: "1", DO_NOT_TRACK: "1", ZERO_NO_UPDATE_CHECK: "1", ZERO_OFFLINE: "1", NO_COLOR: "1", CI: "1" });
  if (!network) env.ZERO_ENTERPRISE = "1";
  return env as NodeJS.ProcessEnv;
}

const cache = new Map<string, ZeroSec>();
/** Finds 0security and asks it what it can do. Undefined when it is not installed or does not start. */
export function zeroSec(env: NodeJS.ProcessEnv = process.env): ZeroSec | undefined {
  const bin = findZeroSec(env);
  if (!bin) return undefined;
  if (cache.has(bin)) return cache.get(bin);
  const run = (args: string[]) => spawnSync(bin, args, { env: zeroEnv(false), encoding: "utf8", timeout: 30_000, windowsHide: true });
  const v = run(["--version"]);
  const version = /\d+\.\d+\.\d+/.exec(v.stdout ?? "")?.[0];
  if (v.status !== 0 || !version) return undefined;
  // Which sbom checks this version has: the list is read from its own help, so a new release is picked up without a change here.
  const help = run(["sbom", "--help"]).stdout ?? "";
  const checks = [...help.matchAll(/^\s{2}([a-z][a-z-]+)\b/gm)].map((m) => m[1]).filter((c) => c !== "help");
  const z = { bin, version, checks };
  cache.set(bin, z);
  return z;
}

export interface ZeroRun { args: string[]; code: number | null; output: string; why?: string }

/** Runs one 0security command. Exit 1 means "found something" for its checks, so only a crash or a timeout is an error. */
export function runZeroSec(z: ZeroSec, args: string[], o: { cwd: string; network?: boolean; timeoutMs?: number; signal?: AbortSignal; stdoutTo?: string }): Promise<ZeroRun> {
  return new Promise((done) => {
    const opts: SpawnOptionsWithoutStdio = { cwd: o.cwd, env: zeroEnv(!!o.network), windowsHide: true };
    const child: ChildProcessWithoutNullStreams = spawn(z.bin, args, opts);
    let output = "", why: string | undefined;
    const stop = (reason: string) => { why = reason; try { if (WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }); else child.kill("SIGKILL"); } catch { /* already gone */ } };
    const timer = setTimeout(() => stop(`stopped after ${Math.round((o.timeoutMs ?? 300_000) / 1000)}s`), o.timeoutMs ?? 300_000);
    o.signal?.addEventListener("abort", () => stop("stopped"), { once: true });
    const keep = (d: Buffer) => { output = (output + d.toString()).slice(-20_000); };
    if (o.stdoutTo) child.stdout.pipe(createWriteStream(o.stdoutTo)); else child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (e) => { clearTimeout(timer); done({ args, code: null, output, why: e.message }); });
    child.on("close", (code) => { clearTimeout(timer); done({ args, code, output, why }); });
  });
}

const MODEL = /\.(pkl|pickle|pt|pth|ckpt|joblib|npy|npz|bin)$/i;
const SKIP = new Set(["node_modules", ".git", "tripwire-runs", ".tripwire", ".venv", "venv", "dist", "build", ".next", "target"]);
/** Is there anything that looks like a model file, so the model check is worth running? */
export function hasModelFiles(folder: string, depth = 6): boolean {
  let entries;
  try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return false; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    if (e.isFile() && MODEL.test(e.name) && !(e.name.endsWith(".bin") && !/model|weights|pytorch/i.test(e.name))) return true;
    if (e.isDirectory() && depth > 0 && !SKIP.has(e.name) && hasModelFiles(join(folder, e.name), depth - 1)) return true;
  }
  return false;
}

export interface ZeroPlanStep {
  check: "agent-config" | "scan-models" | "dependencies";
  args: string[][];
  sarif: string;
  network: boolean;
  /** The last command prints its SARIF instead of writing a file: save what it prints here. */
  stdoutTo?: string;
}
/** What to run for a folder, into outDir. Steps the installed version cannot do are left out and named. */
export function zeroPlan(z: ZeroSec, folder: string, outDir: string, o: { dependencies?: boolean }): { steps: ZeroPlanStep[]; skipped: string[] } {
  mkdirSync(outDir, { recursive: true });
  const steps: ZeroPlanStep[] = [], skipped: string[] = [];
  if (z.checks.includes("agent-config")) steps.push({ check: "agent-config", network: false, sarif: join(outDir, "0security-agent-config.sarif"), args: [["sbom", "agent-config", folder, "--format", "sarif", "-o", join(outDir, "0security-agent-config.sarif")]] });
  else skipped.push(`0security ${z.version} has no AI tool config check yet (it is on their main branch); Tripwire's own check ran instead`);
  if (hasModelFiles(folder)) {
    if (z.checks.includes("scan-models")) steps.push({ check: "scan-models", network: false, sarif: join(outDir, "0security-models.sarif"), stdoutTo: join(outDir, "0security-models.sarif"), args: [["sbom", "scan-models", folder, "--format", "sarif"]] });
    else skipped.push(`0security ${z.version} cannot check model files`);
  }
  if (o.dependencies) {
    if (z.checks.includes("generate") && z.checks.includes("check")) {
      const sbom = join(outDir, "sbom.cdx.json");
      steps.push({ check: "dependencies", network: true, sarif: join(outDir, "0security-dependencies.sarif"), args: [["sbom", "generate", folder, "-o", sbom], ["sbom", "check", sbom, "--format", "sarif", "-o", join(outDir, "0security-dependencies.sarif")]] });
    } else skipped.push(`0security ${z.version} cannot check dependencies`);
  }
  return { steps, skipped };
}

export const zeroInstallHint = () => `Install 0security ${ZEROSEC_TESTED} or newer from https://github.com/0sec-labs/0security/releases, check the file against the release's checksums.txt, then put it on your PATH, set TRIPWIRE_0SECURITY to the file, or put it in ${join(homedir(), ".tripwire", "tools", "0security", `v${ZEROSEC_TESTED}`)}.`;
