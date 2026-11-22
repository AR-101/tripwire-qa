// The CLI's option parser and the commands that need no network: typos are errors with a
// suggestion, init never overwrites, and the exit codes say blocked (2) apart from broken (1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
