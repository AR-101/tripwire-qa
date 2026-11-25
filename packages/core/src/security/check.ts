// The security check: reads a project folder, not a running site. No AI model, the same answer
// every time. Two engines, like the browser checks:
//   - Tripwire's own AI tool check (agentfiles.ts), always
//   - 0security, when it is installed: its AI tool config check (a second opinion on the first),
//     model files, and, only when asked, known advisories in dependencies
// Where both engines report the same thing, the finding says so. Every finding goes on the board
// with evidence, so the report, the bug files and the fix prompt work as they do for other runs.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { TripwireConfig } from "../config.ts";
import { boardState, postFinding } from "../board.ts";
import { startRun } from "../runner.ts";
import { checkAgentFiles, type AgentFileFinding, type Severity } from "./agentfiles.ts";
import { readSarif, writeSarif, type SarifFinding } from "./sarif.ts";
import { runZeroSec, zeroInstallHint, zeroPlan, zeroSec, type ZeroSec } from "./zerosec.ts";

export interface SecurityCheckOptions {
  root: string;
  cfg: TripwireConfig;
  /** The folder to check. The project folder when left out. */
  folder?: string;
  /** Look dependencies up in the public OSV database (sends package names and versions). Off by default. */
  dependencies?: boolean;
  /** Use 0security when it is installed. On by default. */
  zerosec?: boolean;
  version?: string;
  onProgress?: (line: string) => void;
  signal?: AbortSignal;
}

export interface SecurityCheckResult {
  runId: string;
  dir: string;
  folder: string;
  verdict: "Ready" | "Ready with risks" | "Not ready";
  counts: Record<Severity, number>;
  findings: { id: string; type: string; severity?: string; title: string; page?: string }[];
  engines: { tripwire: { files: number }; zerosec?: { version: string; ran: string[]; agreed: number } };
  notChecked: string[];
  seconds: number;
}

/** 0security's agent-config rule ids, as Tripwire's own rule names, so the two engines can agree. */
const SAME_RULE: Record<string, string> = {
  "hidden-unicode": "hidden-text", "injection-phrase": "instruction-wording", "mcp-unpinned-launcher": "unpinned-launcher", "mcp-secret": "secret-in-config",
  "broad-permission": "broad-permission", "hook-command": "hook-command", "mcp-remote-insecure": "remote-insecure", "symlinked-config": "symlinked-config",
};

const EXPECTED: Record<string, string> = {
  "hidden-text": "Every character in a file an AI tool reads is one a person can see.",
  "instruction-wording": "Instructions to an AI tool never tell it to override its rules or keep things from the person.",
  "unpinned-launcher": "Every MCP server starts a fixed, known version.",
  "secret-in-config": "Keys are passed from the environment, never written into the project.",
  "broad-permission": "The AI tool asks before running commands that can do harm.",
  "hook-command": "Hooks run only commands the team knows and trusts.",
  "remote-insecure": "Remote MCP servers are reached over https.",
  "symlinked-config": "Agent files are real files inside the project.",
};

const PRIORITY: Record<Severity, "P1" | "P2" | "P3" | "P4"> = { Critical: "P1", High: "P1", Medium: "P2", Low: "P3" };
const slash = (p: string) => p.split(sep).join("/");

export async function securityCheck(o: SecurityCheckOptions): Promise<SecurityCheckResult> {
  const t0 = Date.now();
  const say = o.onProgress ?? (() => {});
  const folder = resolve(o.folder ?? o.root);
  if (!existsSync(folder)) throw new Error(`${folder} does not exist.`);
  const run = startRun(o.root, o.cfg, { kind: "security", mode: "check", target: slash(folder), challenge: "off" });
  o.signal?.addEventListener("abort", () => { void run.kill.kill("stopped"); }, { once: true });
  const evidence = join(run.dir, "evidence");
  mkdirSync(evidence, { recursive: true });
  const notChecked: string[] = [];

  // ---------- engine 1: Tripwire's own AI tool check ----------
  say("reading the files AI coding tools trust...");
  const own = checkAgentFiles(folder);
  writeFileSync(join(evidence, "security-ai-tools.json"), JSON.stringify(own, null, 2));
  writeFileSync(join(evidence, "security-ai-tools.sarif"), writeSarif(own.findings, o.version ?? "0.0.0"));
  if (own.skipped.length) notChecked.push(`${own.skipped.length} agent file${own.skipped.length === 1 ? "" : "s"} over 1 MB or unreadable: ${own.skipped.slice(0, 5).join(", ")}`);

  // ---------- engine 2: 0security, when installed ----------
  let z: ZeroSec | undefined;
  const ran: string[] = [];
  const theirs: { step: string; found: SarifFinding[]; sarif: string }[] = [];
  if (o.zerosec !== false) z = zeroSec();
  if (!z) {
    notChecked.push(o.zerosec === false ? "0security was switched off for this check" : `dependencies and model files: 0security is not installed. ${zeroInstallHint()}`);
  } else {
    const plan = zeroPlan(z, folder, join(evidence, "0security"), { dependencies: o.dependencies });
    notChecked.push(...plan.skipped);
    if (!o.dependencies) notChecked.push("known advisories in dependencies: turn the dependency check on to look them up (--deps on the command line). It sends package names and versions to api.osv.dev");
    for (const step of plan.steps) {
      say(`0security ${z.version}: ${step.check}...`);
      let failed: string | undefined;
      for (const [i, args] of step.args.entries()) {
        const r = await runZeroSec(z, args, { cwd: folder, network: step.network, signal: run.kill.signal, stdoutTo: i === step.args.length - 1 ? step.stdoutTo : undefined });
        // Exit 0 is clean and 1 is "found something"; anything else is a failure to run.
        if (r.why || (r.code !== 0 && r.code !== 1)) { failed = r.why ?? `exit ${r.code}: ${r.output.trim().split("\n").at(-1) ?? ""}`; break; }
      }
      if (failed || !existsSync(step.sarif)) { notChecked.push(`0security ${step.check} did not finish (${failed ?? "no result file"})`); continue; }
      try {
        theirs.push({ step: step.check, found: readSarif(readFileSync(step.sarif, "utf8")), sarif: slash(relative(run.dir, step.sarif)) });
        ran.push(step.check);
      } catch (e) { notChecked.push(`0security ${step.check}: ${(e as Error).message}`); }
    }
  }

  // ---------- findings ----------
  const agreed = new Set<number>();
  const config = theirs.find((t) => t.step === "agent-config");
  const keyOf = (rule: string, file: string, line?: number) => `${rule}|${file}|${line ?? ""}`;
  const mine = new Map(own.findings.map((f, i) => [keyOf(f.rule, f.file, f.line), i]));
  const extra: SarifFinding[] = [];
  for (const f of config?.found ?? []) {
    const rule = SAME_RULE[f.rule.replace(/^agent-config\//, "")];
    const file = f.where ? slash(isAbsolute(f.where) ? relative(folder, f.where) : f.where) : "";
    const hit = rule ? mine.get(keyOf(rule, file, f.line)) ?? own.findings.findIndex((x) => x.rule === rule && x.file === file) : -1;
    if (hit !== undefined && hit >= 0) agreed.add(hit); else extra.push({ ...f, where: file || f.where });
  }

  const post = (f: Record<string, unknown>) => postFinding(run.dir, { agent: "security", reproduced: "yes", environment: `project files in ${basename(folder)}, read as text`, ...f });
  own.findings.forEach((f: AgentFileFinding, i) => {
    const at = `${f.file}${f.line ? `:${f.line}` : ""}`;
    post({
      type: f.severity === "Low" ? "observation" : "bug", severity: f.severity, priority: PRIORITY[f.severity], page: at, element: f.rule,
      title: f.title.slice(0, 140),
      stepsToReproduce: [`Open ${f.file}${f.line ? ` at line ${f.line}` : ""}`, "Read it the way an AI coding tool does: as instructions and settings it trusts"],
      expected: EXPECTED[f.rule] ?? "The file holds nothing that could steer or weaken an AI tool.",
      actual: `${f.detail}${f.heuristic ? " (A wording rule: worth a look, not proof.)" : ""}`,
      evidence: [
        { kind: "scan", path: "evidence/security-ai-tools.json", caption: `Tripwire AI tool check, rule ${f.rule}${agreed.has(i) ? ". 0security found the same" : ""}` },
        ...(agreed.has(i) && config ? [{ kind: "scan" as const, path: config.sarif, caption: "0security agent-config, the second engine" }] : []),
      ],
      fixHint: `Where to look: ${at}. Suggested change: ${f.fix} Confidence: ${f.heuristic ? "medium" : "high"}`,
    });
  });
  const postTheirs = (f: SarifFinding, step: string, sarif: string) => {
    const pkg = /^(\S+) (\S+) has /.exec(f.detail);
    post({
      type: f.severity === "Low" ? "observation" : "bug", severity: f.severity, priority: PRIORITY[f.severity],
      page: `${f.where ?? "project"}${f.line && f.line > 1 ? `:${f.line}` : ""}`, element: pkg ? `${pkg[1]} ${pkg[2]}` : f.rule,
      title: (step === "dependencies" && pkg ? `${pkg[1]} ${pkg[2]}: ${f.title}` : f.title).slice(0, 140),
      stepsToReproduce: step === "dependencies" && pkg ? [`Open ${f.where ?? "the lockfile"}`, `Find ${pkg[1]} at version ${pkg[2]}`, `Look the advisory up: ${f.helpUri ?? f.rule}`] : [`Open ${f.where ?? "the project"}${f.line ? ` at line ${f.line}` : ""}`, `Check it against ${f.tool} rule ${f.rule}`],
      expected: step === "dependencies" ? "No dependency has a known advisory." : step === "scan-models" ? "Model files load without running code." : "The file holds nothing that could steer or weaken an AI tool.",
      actual: f.detail,
      evidence: [{ kind: "scan", path: sarif, caption: `${f.tool}, rule ${f.rule}` }],
      fixHint: `Where to look: ${f.where ?? "the project"}. Suggested change: ${f.fix ?? (step === "dependencies" ? `${/Fixed in ([\w.+-]*\w)/.exec(f.detail)?.[0] ?? "Update it"}. Update the package that pulls it in, or add an override, then run the tests.` : "Follow the rule's advice")}${f.helpUri ? ` (${f.helpUri})` : ""}. Confidence: ${step === "dependencies" ? "high" : "medium"}`,
    });
  };
  for (const f of extra) postTheirs(f, "agent-config", config!.sarif);
  for (const t of theirs.filter((t) => t.step !== "agent-config")) for (const f of t.found) postTheirs(f, t.step, t.sarif);

  // ---------- verdict and report ----------
  const board = boardState(run.dir).filter((f) => !f.duplicateOf);
  const counts: Record<Severity, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  for (const f of board) if (f.severity) counts[f.severity as Severity]++;
  const bugs = board.filter((f) => f.type === "bug");
  const verdict = bugs.some((f) => f.severity === "Critical" || f.severity === "High") ? "Not ready" : bugs.length ? "Ready with risks" : "Ready";
  notChecked.push("the code itself: a security review of the code needs an AI model (0security scan does it on your own key)", "a running site: use the quick check or a team run for that");
  const seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(join(run.dir, "report.md"), [
    `# Security check: ${o.cfg.name}`, "",
    `Folder: ${slash(folder)}. Read by code alone: no AI model was used. ${own.files.length} AI tool file${own.files.length === 1 ? "" : "s"} read, in ${seconds}s.`, "",
    "## Verdict", `**${verdict}.** ${counts.Critical} Critical, ${counts.High} High, ${counts.Medium} Medium, ${counts.Low} Low.`, "",
    "## What was checked",
    "- Tripwire's AI tool check: hidden characters, planted instructions, unpinned MCP servers, keys in settings, settings that skip permission prompts, hooks and plain-http servers",
    ...(z ? [`- 0security ${z.version}: ${ran.length ? ran.join(", ") : "nothing it could add"}${agreed.size ? ` (agreed with Tripwire on ${agreed.size} finding${agreed.size === 1 ? "" : "s"})` : ""}`] : []),
    ...(ran.includes("dependencies") ? ["- dependencies: package names and versions were sent to api.osv.dev to look up advisories"] : []), "",
    "## Files read", ...(own.files.length ? own.files.map((f) => `- ${f}`) : ["- none: this project has no files AI coding tools read"]), "",
    "## Not checked", ...notChecked.map((n) => `- ${n}`), "",
  ].join("\n"));
  const metaFile = join(run.dir, "run.json");
  writeFileSync(metaFile, JSON.stringify({ ...JSON.parse(readFileSync(metaFile, "utf8")), status: "finished", endedAt: new Date().toISOString(), verdict, engines: { tripwire: own.files.length, zerosec: z?.version ?? null } }, null, 2));
  return {
    runId: run.id, dir: run.dir, folder: slash(folder), verdict, counts, seconds, notChecked,
    findings: board.map((f) => ({ id: f.id, type: f.type, severity: f.severity, title: f.title, page: f.page })),
    engines: { tripwire: { files: own.files.length }, ...(z ? { zerosec: { version: z.version, ran, agreed: agreed.size } } : {}) },
  };
}

/** Puts any scanner's SARIF file on the board of a new security run (ZAP, Nuclei, Semgrep, CodeQL, 0security and others). */
export function importSarif(o: { root: string; cfg: TripwireConfig; file: string }) {
  const raw = readFileSync(o.file, "utf8");
  const found = readSarif(raw);
  const run = startRun(o.root, o.cfg, { kind: "security", mode: "import", target: slash(resolve(o.file)), challenge: "off" });
  const name = `evidence/imported-${basename(o.file).replace(/[^\w.-]+/g, "-")}`;
  copyFileSync(o.file, join(run.dir, name));
  for (const f of found) {
    postFinding(run.dir, {
      agent: "security", type: f.severity === "Low" ? "observation" : "bug", severity: f.severity, priority: PRIORITY[f.severity], reproduced: "no",
      page: `${f.where ?? "unknown"}${f.line ? `:${f.line}` : ""}`, element: f.rule, title: f.title.slice(0, 140),
      stepsToReproduce: [`Open ${f.where ?? "the location the scanner names"}`, `Check it against ${f.tool} rule ${f.rule}`],
      expected: "The scanner finds nothing here.", actual: f.detail, environment: `imported from ${f.tool}`,
      evidence: [{ kind: "scan", path: name, caption: `${f.tool} SARIF, rule ${f.rule}. Imported: Tripwire did not re-test it` }],
      fixHint: `Where to look: ${f.where ?? "see the scanner's report"}. Suggested change: ${f.fix ?? "follow the scanner's advice"}${f.helpUri ? ` (${f.helpUri})` : ""}. Confidence: low`,
    });
  }
  const board = boardState(run.dir).filter((f) => !f.duplicateOf);
  const counts: Record<Severity, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  for (const f of board) if (f.severity) counts[f.severity as Severity]++;
  const metaFile = join(run.dir, "run.json");
  writeFileSync(join(run.dir, "report.md"), [`# Imported findings: ${o.cfg.name}`, "", `From ${basename(o.file)}: ${found.length} result${found.length === 1 ? "" : "s"} from ${[...new Set(found.map((f) => f.tool))].join(", ") || "no tool"}. Tripwire did not re-test them.`, "", `${counts.Critical} Critical, ${counts.High} High, ${counts.Medium} Medium, ${counts.Low} Low.`, ""].join("\n"));
  writeFileSync(metaFile, JSON.stringify({ ...JSON.parse(readFileSync(metaFile, "utf8")), status: "finished", endedAt: new Date().toISOString(), verdict: "Imported" }, null, 2));
  return { runId: run.id, dir: run.dir, imported: found.length, counts };
}
