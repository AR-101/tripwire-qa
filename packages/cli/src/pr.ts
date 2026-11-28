// tripwire pr: branch and pull request runs.
//   App mode:          tripwire pr <number> | --base B --head H | --ci   (build, plan, team, report, comment, check)
//   Claude Code mode:  tripwire pr prepare ... , then the session is the Lead, then tripwire pr finish
// Read-only git for the Change Impact sub-agent: tripwire pr diff | files | read | grep
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { TripwireConfig } from "@tripwire/core";
import { ensureModels } from "./doctor.ts";
import { parseArgs, numberOpt, UsageError } from "./args.ts";

const out = (x: unknown) => console.log(typeof x === "string" ? x : JSON.stringify(x, null, 2));
const rel = (root: string, p: string) => { const r = relative(root, p); return r && !r.startsWith("..") && !isAbsolute(r) ? r.replaceAll("\\", "/") : p; };
const say = (msg: string) => process.stderr.write(`${msg}\n`);

export const PR_HELP = `Branch and pull request runs
  pr <number> [--repo DIR] [--post] [--budget 5] [--fail-on fail|warn|never] [--keep-builds] [--json]
                                      App mode: test a GitHub PR end to end (needs GITHUB_TOKEN)
  pr --base main --head BRANCH [--repo DIR] [--title T]   App mode on two local branches (nothing posted)
  pr --ci                             inside a GitHub Actions pull_request workflow (posts the comment and check)
  pr prepare (<number> | --base B --head H) [--repo DIR] [--head-url U] [--base-url U] [--post]
                                      Claude Code mode, step 1: builds, run folder and change plan
  pr plan --file impact.json | --fallback
                                      Claude Code mode: the Change Impact agent's JSON becomes the plan
                                      (--fallback: it failed, so every critical flow is in scope)
  pr diff [--path P] | files [--under DIR] [--match "*.ts"] [--ref base] | read PATH [--ref base] | grep TEXT [--ref base]
                                      read-only git on the active PR run's two commits (secrets are refused)
  pr finish [--post] [--incomplete] [--verdict V] [--no-pdf] [--keep-builds] [--json]
                                      verdict from the board, report, PR comment (and check run with --post), stop builds
  pr stop                             stop the active PR run's builds and remove its worktrees
`;

function parse(argv: string[], bools: string[], values: string[], command = "pr") {
  const p = parseArgs(argv, { bool: bools, value: values }, command);
  return { pos: p.pos, b: p.bool, v: p.val };
}
const num = (v: string | undefined, name: string, o: { min?: number; int?: boolean } = {}) =>
  numberOpt({ pos: [], bool: {}, list: {}, val: v === undefined ? {} : { [name]: v } }, name, o);

const token = () => process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";

async function repositoryOf(repo: string, given?: string) {
  if (given) return given;
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const core = await import("@tripwire/core");
  const gh = await import("@tripwire/github");
  const remote = (await core.git(repo, ["remote", "get-url", "origin"], { allowFail: true })).trim();
  const r = remote ? gh.repositoryFromRemote(remote) : null;
  if (!r) throw new Error("Cannot tell which GitHub repository this is. Pass --repository owner/name.");
  return r;
}

interface Target {
  base: string; head: string; baseSha?: string; headSha?: string;
  number?: number; title?: string; url?: string; body?: string; author?: string; repository?: string; fork?: boolean;
}

/** Works out what to test: the workflow event, a PR number (GitHub API) or two local refs. */
async function resolveTarget(repo: string, o: { pos: string[]; b: Record<string, boolean>; v: Record<string, string> }): Promise<Target> {
  const gh = await import("@tripwire/github");
  if (o.b.ci) {
    const ev = gh.readPullEvent();
    return { ...ev, repository: ev.repository };
  }
  const n = o.pos[0] ? Number(o.pos[0].replace(/^#/, "")) : NaN;
  if (Number.isInteger(n) && n > 0) {
    const repository = await repositoryOf(repo, o.v.repository);
    if (!token()) throw new Error(`Testing PR #${n} reads it from GitHub, so set GITHUB_TOKEN (or use --base and --head with local branches).`);
    const p = await new gh.GitHub({ token: token(), repository }).pull(n);
    const core = await import("@tripwire/core");
    // The PR's commits must be in this clone. For a PR from a fork, fetch its head first.
    for (const sha of [p.baseSha, p.headSha]) {
      try { await core.resolveRef(repo, sha); } catch {
        say(`fetching PR #${n} from origin`);
        await core.git(repo, ["fetch", "--quiet", "origin", `pull/${n}/head`, p.base], { allowFail: true });
        await core.resolveRef(repo, sha);
      }
    }
    return { ...p, repository };
  }
  if (!o.v.base || !o.v.head) throw new Error("Say what to test: a PR number, or --base <branch> --head <branch>.");
  return { base: o.v.base, head: o.v.head, title: o.v.title, repository: o.v.repository };
}

function githubFor(t: Target) {
  if (!t.repository || !t.number) throw new Error("Posting needs a PR number and its repository (owner/name).");
  if (!token()) throw new Error("Posting to GitHub needs GITHUB_TOKEN (in a workflow, the github-token input).");
  return import("@tripwire/github").then((gh) => new gh.GitHub({ token: token(), repository: t.repository! }));
}

function linksFor(runId: string) {
  return import("@tripwire/github").then((gh) => {
    const reportUrl = gh.workflowRunUrl();
    return reportUrl ? { reportUrl, artifactName: process.env.TRIPWIRE_ARTIFACT_NAME || "tripwire-report" } : {};
  });
}

/** In a workflow, step outputs for the Action (run folder, verdict). */
function setOutputs(o: Record<string, string>) {
  const f = process.env.GITHUB_OUTPUT;
  if (f) for (const [k, v] of Object.entries(o)) appendFileSync(f, `${k}=${v}\n`);
}

const ACTIVE = (root: string) => join(root, "tripwire-runs", "CURRENT");
async function activePr(root: string) {
  const core = await import("@tripwire/core");
  const dir = core.currentRun(root);
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  if (run.kind !== "pr" || !run.pr) throw new Error(`The active run (${rel(root, dir)}) is not a PR run. Start one with \`tripwire pr prepare\`.`);
  const builds = core.readBuilds(dir);
  return { dir, run, pr: run.pr as import("@tripwire/core").PrInfo, repo: builds?.repo ?? root };
}

async function findPreviewFor(cfg: TripwireConfig, t: Target) {
  if (!cfg.preview?.provider || !t.repository || !token()) return undefined;
  const gh = await import("@tripwire/github");
  const client = new gh.GitHub({ token: token(), repository: t.repository });
  return (sha: string) => client.findPreview(cfg.preview!.provider, sha, t.number);
}

export async function prCommand(root: string, cfg: TripwireConfig, args: string[]) {
  const core = await import("@tripwire/core");
  const sub = args[0];

  // ----- read-only git for the Change Impact agent -----
  if (sub === "diff" || sub === "files" || sub === "read" || sub === "grep") {
    const o = parse(args.slice(1), [], ["path", "under", "match", "ref", "context"], `pr ${sub}`);
    const { pr, repo } = await activePr(root);
    const ref = o.v.ref === "base" ? pr.baseSha : o.v.ref && o.v.ref !== "head" ? (() => { throw new UsageError('--ref is "head" or "base"'); })() : pr.headSha;
    if (sub === "diff") {
      if (o.v.path) return out(await core.diffText(repo, pr.baseSha, pr.headSha, { path: o.v.path, context: num(o.v.context, "context", { min: 0, int: true }) }));
      const files = await core.changedFiles(repo, pr.baseSha, pr.headSha);
      out(files.map((f) => `${f.status.padEnd(8)} +${f.additions}/-${f.deletions}  ${f.oldPath ? `${f.oldPath} -> ` : ""}${f.path}`).join("\n"));
      return out(await core.diffText(repo, pr.baseSha, pr.headSha, { context: num(o.v.context, "context", { min: 0, int: true }) }));
    }
    if (sub === "files") { const r = await core.listFiles(repo, ref, { under: o.v.under, match: o.v.match }); return out([...r.files, ...(r.truncated ? [`… ${r.total - r.files.length} more`] : [])].join("\n")); }
    if (sub === "read") { if (!o.pos[0]) throw new Error("tripwire pr read <path>"); const r = await core.readAt(repo, ref, o.pos[0]); return out(r.binary ? `${r.path} is a binary file` : r.text); }
    if (!o.pos[0]) throw new Error("tripwire pr grep <text>");
    const r = await core.grepAt(repo, ref, o.pos.join(" "));
    return out([...r.matches, ...(r.total > r.matches.length ? [`… ${r.total - r.matches.length} more`] : [])].join("\n") || "no matches");
  }

  if (sub === "stop") {
    parse(args.slice(1), [], [], "pr stop");
    const { dir } = await activePr(root);
    const r = await core.stopBuilds(dir);
    return out(`stopped ${r.stopped} app${r.stopped === 1 ? "" : "s"}, removed ${r.removed} worktree${r.removed === 1 ? "" : "s"}`);
  }

  if (sub === "plan") {
    const o = parse(args.slice(1), ["fallback"], ["file"], "pr plan");
    if (!o.v.file && !o.b.fallback) throw new Error("tripwire pr plan --file impact.json (the Change Impact agent's Output schema JSON), or --fallback to test every critical flow");
    const { dir } = await activePr(root);
    const plan = o.b.fallback
      ? core.saveFallbackPlan(dir, root, cfg)
      : core.savePlanFromImpact(dir, root, cfg, JSON.parse(readFileSync(resolve(o.v.file), "utf8")));
    return out({ saved: rel(root, join(dir, "change-impact.md")), risk: plan.risk, agents: plan.agents.map((a) => ({ type: a.type, scope: a.scope, successCriteria: a.successCriteria })), allowedTypes: plan.allowedTypes, notes: plan.notes });
  }

  if (sub === "finish") {
    const o = parse(args.slice(1), ["post", "incomplete", "no-pdf", "no-clips", "keep-builds", "json"], ["verdict"], "pr finish");
    const { dir, run, pr } = await activePr(root);
    say(`compiling ${rel(root, dir)}`);
    const c = await core.compileModeA(dir, { finished: !o.b.incomplete, leadVerdict: o.v.verdict, pdf: !o.b["no-pdf"], clips: !o.b["no-clips"] });
    for (const e of c.built.errors) say(`problem: ${e}`);
    const links = await linksFor(run.id);
    const done = await core.finishPr(dir, { links, keepBuilds: o.b["keep-builds"] });
    let posted = "not posted (add --post)";
    if (o.b.post) posted = await post({ ...pr, repository: pr.repository }, dir, done, run.prCheckRunId, links);
    if (!core.verdictPasses(done.verdict)) process.exitCode = 1;
    if (o.b.json) return out({ run: rel(root, dir), verdict: done.verdict, passed: core.verdictPasses(done.verdict), notes: c.notes, comment: rel(root, done.commentFile), report: c.built.html ? rel(root, c.built.html) : null, pdf: c.built.pdf ? rel(root, c.built.pdf.file) : null, github: posted, errors: c.built.errors });
    out([
      `verdict      ${done.verdict}`,
      ...c.notes.map((n) => `note         ${n}`),
      `comment      ${rel(root, done.commentFile)}`,
      `report       ${c.built.html ? rel(root, c.built.html) : "not written"}${c.built.pdf ? ` and ${rel(root, c.built.pdf.file)}` : ""}`,
      `github       ${posted}`,
      `builds       ${o.b["keep-builds"] ? "left running (tripwire pr stop)" : `stopped ${done.stopped.stopped}, worktrees removed ${done.stopped.removed}`}`,
    ].join("\n"));
    return;
  }

  // ----- prepare (Claude Code mode) or the whole run (App mode) -----
  const prepareOnly = sub === "prepare";
  const o = parse(prepareOnly ? args.slice(1) : args, ["ci", "post", "keep-builds", ...(prepareOnly ? [] : ["json"])], ["repo", "base", "head", "title", "head-url", "base-url", "repository", ...(prepareOnly ? [] : ["budget", "concurrency", "fail-on"])], prepareOnly ? "pr prepare" : "pr");
  if (o.v["fail-on"] && !["fail", "warn", "never"].includes(o.v["fail-on"])) throw new UsageError(`--fail-on is fail, warn or never (got "${o.v["fail-on"]}").`);
  if (!prepareOnly && o.pos.length && !/^#?\d+$/.test(o.pos[0])) throw new UsageError(`Unknown: tripwire pr ${o.pos[0]}. Give a PR number, --base and --head, or a subcommand (prepare, plan, diff, files, read, grep, finish, stop). Try \`tripwire pr --help\`.`);
  if (o.b.ci) o.b.post = true;
  const repo = resolve(o.v.repo ?? (o.b.ci ? process.env.GITHUB_WORKSPACE ?? root : root));
  const t = await resolveTarget(repo, o);
  const gh = o.b.post ? await githubFor(t) : null;
  if (o.b.ci && t.fork) say("This PR comes from a fork. Workflows on pull_request get a read-only token for forks, so the comment and check may be refused; the run itself is unaffected.");
  const start = {
    root, cfg, repo, base: t.base, head: t.head, baseSha: t.baseSha, headSha: t.headSha,
    number: t.number, title: t.title, url: t.url, body: t.body, author: t.author, repository: t.repository,
    headUrl: o.v["head-url"], baseUrl: o.v["base-url"], headCheckout: o.b.ci ? repo : undefined,
    findPreview: await findPreviewFor(cfg, t), onStep: (m: string) => say(m),
  };
  let checkId: number | undefined;
  if (gh && t.headSha) {
    const gl = await import("@tripwire/github");
    try { checkId = await gh.startCheck(t.headSha, { detailsUrl: gl.workflowRunUrl() }); } catch (e) { say(`could not start the check run: ${(e as Error).message}`); }
  }

  if (prepareOnly) {
    let p: Awaited<ReturnType<typeof core.preparePr>>;
    try { p = await core.preparePr({ ...start, mode: "claude-code" }); }
    catch (e) { if (gh && checkId) await gh.completeCheck(checkId, { conclusion: "failure", title: "INCOMPLETE: the build did not start", summary: String((e as Error).message).slice(0, 2000) }).catch(() => {}); throw e; }
    if (checkId) writeFileSync(join(p.dir, "run.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(p.dir, "run.json"), "utf8")), prCheckRunId: checkId }, null, 2));
    writeFileSync(ACTIVE(root), p.runId);
    const head = p.builds.sides.find((s) => s.role === "head")!, base = p.builds.sides.find((s) => s.role === "base");
    return out({
      run: rel(root, p.dir),
      change: `${p.summary.files.length} files (+${p.summary.additions}/-${p.summary.deletions}), ${p.summary.kind}`,
      head: `${head.url} (${head.source}${head.port ? `, port ${head.port}` : ""})`,
      base: base ? `${base.url} (${base.source})` : "none: every bug counts as new",
      ...(p.summary.codeMap ? { codeMap: { engine: p.summary.codeMap.engine, reaches: p.summary.codeMap.routes.slice(0, 30).map((r) => `${core.routeLabel(r)} (${r.file}:${r.line})`), notInMap: p.summary.codeMap.notInMap, notes: p.summary.codeMap.notes } } : {}),
      plan: p.plan ? { source: p.plan.source, risk: p.plan.risk, agents: p.plan.agents.map((a) => ({ type: a.type, scope: a.scope, successCriteria: a.successCriteria })), allowedTypes: p.plan.allowedTypes } : "needs the Change Impact agent: spawn tripwire-change-impact, then `tripwire pr plan --file <its JSON>`",
      next: p.plan ? "Spawn the plan's agents, then the Reviewer for every bug (with the base URL), then `tripwire pr finish`." : "Spawn tripwire-change-impact with this run folder; it reads the change with `pnpm -s tripwire pr diff|files|read|grep`.",
    });
  }

  // App mode, start to end.
  const models = core.resolveModels(cfg);
  await ensureModels(models);
  const t0 = Date.now();
  const clock = () => { const s = Math.round((Date.now() - t0) / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
  const line = (who: string, msg: string) => (o.b.json ? process.stderr : process.stdout).write(`${clock()}  ${who.padEnd(24)} ${msg}\n`);
  let team: import("@tripwire/core").Team | undefined;
  let runDir: string | undefined;
  // Ctrl+C, or SIGTERM when CI cancels the job.
  const stopAll = (sig: string) => { line("run", `${sig === "SIGINT" ? "Stop pressed" : `${sig} received`}: stopping every agent, browser and build`); if (team) void team.run.kill.kill(`stopped from the terminal (${sig})`); };
  process.once("SIGINT", stopAll);
  process.once("SIGTERM", stopAll);
  try {
    const links = await linksFor("");
    const res = await core.runPr({ ...start, mode: "app" }, {
      models, budgetUsd: num(o.v.budget, "budget", { min: 0.01 }), concurrency: num(o.v.concurrency, "concurrency", { min: 1, int: true }),
      onEvent: (e) => {
        const who = e.agentId ?? "run";
        if (e.type === "agent.spawn") line(who, `spawned on ${e.model} (${(e.scope as string[]).join(", ")})`);
        else if (e.type === "agent.done") line(who, `${e.status} after ${e.stepsUsed ?? 0} steps${e.summary ? `: ${String(e.summary).slice(0, 140)}` : e.error ? `: ${String(e.error).slice(0, 140)}` : ""}`);
        else if (e.type === "pr.plan") line("run", `change plan (${e.source}, risk ${e.risk}): ${(e.agents as string[]).join(", ")}`);
        else if (e.type === "tool" && (e.tool === "findings.post" || e.tool === "findings.review" || !e.ok)) line(who, `${e.tool} ${e.ok ? "" : "failed "}${String(e.output).replace(/\s+/g, " ").slice(0, 120)}`);
        else if (e.type === "compile") line("run", `compiling (verdict ${e.verdict}, ${e.confirmed} confirmed bugs)`);
      },
    }, { links, keepBuilds: o.b["keep-builds"], onTeam: (x) => { team = x; }, onPrepared: (p) => { runDir = p.dir; line("run", `${rel(root, p.dir)}: head ${p.info.headUrl}${p.info.baseUrl ? `, base ${p.info.baseUrl}` : ""}${p.plan ? `, plan ${p.plan.agents.map((a) => a.type).join(", ")}` : ", asking Change Impact for a plan"}`); } });
    let posted = "not posted";
    if (gh) posted = await post(t, res.dir, res, checkId, links);
    line("run", `verdict ${res.verdict}. ${res.check.title}`);
    line("run", `comment ${rel(root, res.commentFile)}; github ${posted}`);
    setOutputs({ "run-dir": res.dir, verdict: res.verdict });
    const failOn = o.v["fail-on"] ?? "fail";
    const failed = failOn === "warn" ? res.verdict !== "PASS" : failOn === "never" ? false : !core.verdictPasses(res.verdict);
    if (failed) process.exitCode = 1;
    if (o.b.json) return out({ run: rel(root, res.dir), verdict: res.verdict, failed, check: res.check.title, comment: rel(root, res.commentFile), github: posted, report: rel(root, join(res.dir, "report.html")) });
    return out(rel(root, join(res.dir, "report.html")));
  } catch (e) {
    if (runDir) setOutputs({ "run-dir": runDir, verdict: "INCOMPLETE" });
    if (gh && t.number) {
      const msg = String((e as Error).message).replace(/@(?=\w)/g, "@​").slice(0, 1500);
      await gh.upsertComment(t.number, `${core.COMMENT_MARKER}\n### ⏸️ Tripwire QA: INCOMPLETE\n\n**The run could not finish, so Tripwire cannot vouch for this change yet.**\n\n\`\`\`\n${msg}\n\`\`\``).catch(() => {});
      if (checkId) await gh.completeCheck(checkId, { conclusion: "failure", title: "INCOMPLETE: the run could not finish", summary: msg }).catch(() => {});
    }
    throw e;
  } finally {
    process.off("SIGINT", stopAll);
    process.off("SIGTERM", stopAll);
  }
}

async function post(t: Target, dir: string, done: { comment: string; check: { conclusion: "success" | "failure"; title: string; summary: string; text: string } }, checkId: number | undefined, links: { reportUrl?: string }) {
  const gh = await githubFor(t);
  const parts: string[] = [];
  const c = await gh.upsertComment(t.number!, done.comment);
  parts.push(`comment ${c.action}${c.url ? ` (${c.url})` : ""}`);
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const sha = run.pr?.headSha ?? t.headSha;
  let id = checkId;
  if (!id && sha) id = await gh.startCheck(sha, { detailsUrl: links.reportUrl });
  if (id) { await gh.completeCheck(id, { ...done.check, detailsUrl: links.reportUrl }); parts.push(`check run ${done.check.conclusion}`); }
  if (!existsSync(join(dir, "pr-result.json"))) return parts.join(", ");
  const r = JSON.parse(readFileSync(join(dir, "pr-result.json"), "utf8"));
  writeFileSync(join(dir, "pr-result.json"), JSON.stringify({ ...r, posted: { comment: c.action, commentUrl: c.url, checkRunId: id, at: new Date().toISOString() } }, null, 2));
  return parts.join(", ");
}
