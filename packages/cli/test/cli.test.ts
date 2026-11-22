// The CLI's option parser and the commands that need no network: typos are errors with a
// suggestion, init never overwrites, and the exit codes say blocked (2) apart from broken (1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, numberOpt, choiceOpt, nearest, UsageError } from "../src/args.ts";

const CLI = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const tw = (args: string[], cwd = REPO) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: "" } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test("parser: switches, values, --x=v, lists, -- and positionals", () => {
  const p = parseArgs(["run1", "--dry-run", "--only", "new", "--finding=F-001", "--finding", "F-002", "--", "--not-an-option"], { bool: ["dry-run"], value: ["only"], list: ["finding"] }, "jira push");
  assert.deepEqual(p.pos, ["run1", "--not-an-option"]);
  assert.equal(p.bool["dry-run"], true);
  assert.equal(p.val.only, "new");
  assert.deepEqual(p.list.finding, ["F-001", "F-002"]);
});

test("parser: unknown options, missing values and switches given values are errors", () => {
  assert.throws(() => parseArgs(["--dryrun"], { bool: ["dry-run"] }, "jira push"), (e: unknown) => e instanceof UsageError && /Did you mean --dry-run\?/.test(e.message));
  assert.throws(() => parseArgs(["--zzz"], { bool: ["dry-run"] }, "jira push"), (e: unknown) => e instanceof UsageError && !/Did you mean/.test(e.message));
  assert.throws(() => parseArgs(["--budget"], { value: ["budget"] }, "run"), /--budget needs a value/);
  assert.throws(() => parseArgs(["--budget", "--json"], { value: ["budget"], bool: ["json"] }, "run"), /--budget needs a value/);
  assert.throws(() => parseArgs(["--json=yes"], { bool: ["json"] }, "run"), /is a switch/);
  assert.equal(nearest("reprot", ["report", "runs", "run"]), "report");
  assert.equal(nearest("xyz", ["report"]), undefined);
});

test("number and choice options check their range", () => {
  const p = parseArgs(["--budget", "abc", "--kind", "smok", "--concurrency", "2.5"], { value: ["budget", "kind", "concurrency"] }, "run");
  assert.throws(() => numberOpt(p, "budget"), /must be a number/);
  assert.throws(() => numberOpt(p, "concurrency", { int: true }), /whole number/);
  assert.throws(() => choiceOpt(p, "kind", ["full", "smoke"] as const), /Did you mean smoke\?/);
  assert.equal(numberOpt(parseArgs([], { value: ["budget"] }, "run"), "budget"), undefined);
  assert.equal(choiceOpt(parseArgs([], { value: ["kind"] }, "run"), "kind", ["full", "smoke"] as const, "full"), "full");
});

test("help, version and typos at the command line", () => {
  assert.match(tw(["--version"]).out, /^tripwire \d+\.\d+\.\d+/);
  const h = tw(["help"]);
  assert.equal(h.code, 0);
  assert.match(h.out, /Exit codes/);
  assert.match(tw(["jira", "--help"]).out, /tripwire jira push/);
  assert.match(tw(["help", "tickets"]).out, /--to jira\|mcp:NAME/);
  const typo = tw(["reprot"]);
  assert.equal(typo.code, 1);
  assert.match(typo.err, /Did you mean report\?/);
  const opt = tw(["report", "--no-pfd"]);
  assert.equal(opt.code, 1);
  assert.match(opt.err, /Did you mean --no-pdf\?/);
  assert.match(tw(["run", "--fail-on", "rsiks"]).err, /Did you mean risks\?/);
});

test("exit code 2 when the allowlist says no", () => {
  const r = tw(["crawl", "http://example.com"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /BLOCKED/);
  assert.equal(tw(["guard", "http://example.com"]).code, 2);
  assert.equal(tw(["guard", "http://127.0.0.1:4100/login"]).code, 0);
});

test("init writes a config and .gitignore lines once, and never overwrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "tripwire-init-"));
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n.env\n");
  const a = tw(["init", "--name", "Shop", "--target", "https://staging.shop.test/app"], dir);
  assert.equal(a.code, 0, a.err);
  const cfg = readFileSync(join(dir, "tripwire.config.ts"), "utf8");
  assert.match(cfg, /url: "https:\/\/staging\.shop\.test", env: "staging"/);
  assert.match(cfg, /testAccounts: "env:TRIPWIRE_TEST_ACCOUNTS"/);
  assert.doesNotMatch(cfg, /password"?\s*:\s*"[^."]/i, "no password value in the config");
  const gi = readFileSync(join(dir, ".gitignore"), "utf8");
  for (const line of ["tripwire-runs/", "evidence/", ".tripwire/"]) assert.ok(gi.split("\n").includes(line), line);
  assert.equal(gi.split("\n").filter((l) => l === ".env").length, 1, ".env not added twice");

  writeFileSync(join(dir, "tripwire.config.ts"), "// mine\n");
  const b = tw(["init", "--target", "https://other.test"], dir);
  assert.equal(b.code, 0);
  assert.match(b.out, /already here, left as it is/);
  assert.equal(readFileSync(join(dir, "tripwire.config.ts"), "utf8"), "// mine\n");
  assert.equal(readFileSync(join(dir, ".gitignore"), "utf8"), gi, ".gitignore unchanged the second time");
  assert.equal(tw(["init", "--env", "prod"], dir).code, 1);
});

test("doctor: reports each check with a fix, as JSON too, and never needs a key", () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-doctor-"));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir, ANTHROPIC_API_KEY: "", GOOGLE_API_KEY: "", GEMINI_API_KEY: "", OPENAI_API_KEY: "", XAI_API_KEY: "", OLLAMA_URL: "http://127.0.0.1:9" };
  const none = spawnSync(process.execPath, [CLI, "doctor", "--json"], { cwd: dir, env, encoding: "utf8" });
  assert.equal(none.status, 1, "no config is something to fix");
  assert.match(JSON.parse(none.stdout).checks.find((c: any) => c.name === "Config").fix, /tripwire init/);
  spawnSync(process.execPath, [CLI, "init", "--target", "http://127.0.0.1:9"], { cwd: dir, env, encoding: "utf8" });
  const r = spawnSync(process.execPath, [CLI, "doctor", "--json"], { cwd: dir, env, encoding: "utf8" });
  const j = JSON.parse(r.stdout);
  const by = Object.fromEntries(j.checks.map((c: any) => [c.name, c]));
  assert.equal(by.Config.status, "ok");
  assert.equal(by.Target.status, "warn");
  assert.equal(by.Models.status, "warn", "no key and no Ollama is a note, not a failure: Claude Code mode needs neither");
  assert.match(by.Models.fix, /Claude Code mode/);
  const run = spawnSync(process.execPath, [CLI, "run", "--kind", "smoke"], { cwd: dir, env, encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /The run was not started/);
});

test("Claude Code mode: a High bug cannot finish a run as Ready until it survives the challenge round", () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-cc-challenge-"));
  tw(["init", "--target", "http://127.0.0.1:9"], dir);
  const run = tw(["run", "new", "--kind", "smoke"], dir).out.trim();
  assert.match(run, /tripwire-runs/);
  const runDir = resolve(dir, run.replace(/^.*(tripwire-runs[\\/][^\s"]+).*$/s, "$1"));
  assert.equal(JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")).challenge, "serious");
  mkdirSync(join(runDir, "evidence"), { recursive: true });
  for (const f of ["first.png", "rebut.png", "fresh.png"]) writeFileSync(join(runDir, "evidence", f), "png");
  const json = (o: unknown) => { const f = join(dir, `in-${Math.random().toString(36).slice(2)}.json`); writeFileSync(f, JSON.stringify(o)); return ["--file", f]; };
  const posted = tw(["board", "post", ...json({ agent: "smoke-1", type: "bug", title: "Pay button makes two bookings", page: "/pay", severity: "High", priority: "P1", stepsToReproduce: ["Open /pay", "Press Pay twice"], expected: "one booking", actual: "two bookings", evidence: [{ kind: "screenshot", path: "evidence/first.png" }] })], dir);
  assert.match(posted.out, /F-001/);

  // The Lead says Ready with risks, but the bug still owes its challenge.
  const early = JSON.parse(tw(["run", "finish", "--verdict", "Ready with risks"], dir).out);
  assert.equal(early.verdict, "Incomplete");
  assert.match(early.next, /challenge round on F-001/);
  assert.match(early.notes.join(" "), /never challenged/);

  assert.equal(tw(["board", "attack", "--as", "smoke-2", ...json({ findingId: "F-001", none: "nothing wrong here at all" })], dir).code, 1, "only a Skeptic attacks");
  assert.equal(tw(["board", "attack", "--as", "skeptic-1", ...json({ findingId: "F-001", attacks: [{ level: "FATAL", title: "It is one booking shown twice", problem: "Compare the two booking ids on the bookings page." }] })], dir).code, 0);
  const bad = tw(["board", "defend", "--as", "smoke-2", ...json({ findingId: "F-001", answers: [{ n: 1, decision: "rebut", answer: "They are different bookings." }] })], dir);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /needs fresh evidence/);
  assert.equal(tw(["board", "defend", "--as", "smoke-2", ...json({ findingId: "F-001", answers: [{ n: 1, decision: "rebut", answer: "Bookings 1021 and 1022 have different ids.", evidence: ["evidence/rebut.png"] }] })], dir).code, 0);
  assert.match(tw(["board", "challenge", "F-001"], dir).out, /\[FATAL\] It is one booking shown twice[\s\S]*Answer \(rebutted\)/);
  const judged = JSON.parse(tw(["board", "judge", "--as", "reviewer-1", ...json({ findingId: "F-001", reproduced: true, freshEvidence: ["evidence/fresh.png"], scores: { reproduced: 9, evidence: 8, impact: 8, steps: 7 }, rulings: [{ n: 1, state: "rebutted" }], reason: "Two bookings with different ids, both charged." })], dir).out);
  assert.equal(judged.survived, true);

  const done = tw(["run", "finish", "--verdict", "Ready with risks"], dir);
  assert.equal(done.code, 0);
  assert.equal(JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")).verdict, "Ready with risks");
  const state = JSON.parse(tw(["board", "challenge", "--json"], dir).out);
  assert.deepEqual(state.survived, ["F-001"]);
  assert.deepEqual(state.notChallenged, []);
});

test("Claude Code mode crowd: Tripwire deals the personas and counts; a claim without the last milestone is not reached", () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-cc-crowd-"));
  tw(["init", "--target", "http://127.0.0.1:9"], dir);
  const cfgFile = join(dir, "tripwire.config.ts");
  writeFileSync(cfgFile, readFileSync(cfgFile, "utf8").replace("budgetUsd: 2,", 'budgetUsd: 2,\n  crowd: { goals: [{ name: "buy", start: "/", milestones: [{ name: "Shop", url: "^/shop" }, { name: "Done", url: "^/done" }] }] },'));
  const started = JSON.parse(tw(["crowd", "new", "--users", "4", "--seed", "5", "--goal", "buy"], dir).out);
  assert.equal(started.users.length, 4);
  assert.equal(started.start, "http://127.0.0.1:9/");
  assert.equal(new Set(started.users.map((u: { persona: string }) => u.persona)).size, 4);
  const again = JSON.parse(tw(["crowd", "new", "--users", "4", "--seed", "5", "--goal", "buy"], dir).out);
  assert.deepEqual(again.users.map((u: { persona: string }) => u.persona), started.users.map((u: { persona: string }) => u.persona), "same seed, same personas");
  const runDir = resolve(dir, again.run.replace(/^.*(tripwire-runs[\\/][^\s"]+).*$/s, "$1"));
  mkdirSync(join(runDir, "evidence"), { recursive: true });
  const rec = (id: string, o: Record<string, unknown>) => {
    writeFileSync(join(runDir, "evidence", `${id}-end.png`), "png");
    const f = join(dir, `${id}.json`);
    writeFileSync(f, JSON.stringify({ steps: 6, evidence: [`evidence/${id}-end.png`], ...o }));
    return tw(["crowd", "record", "--as", id, "--file", f], dir);
  };
  const B = "http://127.0.0.1:9";
  assert.equal(rec("user-1", { ended: "done", text: "The page says thank you.", urls: [`${B}/`, `${B}/shop`, `${B}/done`] }).code, 0);
  assert.equal(rec("user-2", { ended: "done", text: "I pressed buy, so it is done.", urls: [`${B}/`, `${B}/shop`] }).code, 0);
  assert.equal(rec("user-3", { ended: "gave_up", text: "I could not find the basket anywhere.", urls: [`${B}/`, `${B}/shop`] }).code, 0);
  const outside = rec("user-4", { ended: "gave_up", text: "I ended up somewhere else.", urls: ["https://example.com/"] });
  assert.equal(outside.code, 2, "a page outside the allowlist is refused");
  assert.equal(rec("user-9", { ended: "done", text: "Not a user of this crowd.", urls: [`${B}/`] }).code, 1);

  const done = JSON.parse(tw(["crowd", "finish"], dir).out);
  assert.equal(done.result, "1 of 4 reached the goal");
  assert.deepEqual(done.counts, { reached: 1, gave_up: 1, stuck: 1, out_of_budget: 0, stopped: 0, error: 1 });
  assert.deepEqual(done.funnel, [{ milestone: "Shop", reached: 3 }, { milestone: "Done", reached: 1 }]);
  const crowd = JSON.parse(readFileSync(join(runDir, "crowd.json"), "utf8"));
  const u2 = crowd.users.find((u: { id: string }) => u.id === "user-2");
  assert.deepEqual([u2.outcome, u2.verified], ["stuck", false], "user 2 said done but never reached /done");
  assert.match(crowd.users.find((u: { id: string }) => u.id === "user-4").said, /never reported back/);
  assert.match(readFileSync(join(runDir, "report.html"), "utf8"), /<h2>User crowd<\/h2>/);
  assert.equal(JSON.parse(readFileSync(join(runDir, "run.json"), "utf8")).verdict, "1 of 4 reached the goal");
});
