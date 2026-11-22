// Branch and PR runs, without any model: diff reading, the change plan, the allowlist's preview
// wildcards, the PR verdict, the base-branch check on the board, local builds and the PR comment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  boardState, buildEnv, changedFiles, checkPath, checkRef, checkUrl, classifyFile, diffText, fallbackPlan, finishPr,
  fixedPlan, gitTools, newRun, planFromImpact, portInUse, postFinding, preparePr, prVerdict, readAt, readBuilds,
  renderPrComment, stopBuilds, summarizeChange, wildcardProblem, ChangeImpactOutput, COMMENT_MARKER, type TripwireConfig,
} from "../src/index.ts";

function fixtureRepo() {
  const dir = mkdtempSync(join(tmpdir(), "tw-pr-repo-"));
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=Tripwire Test", "-c", "user.email=test@tripwire.invalid", "-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8" }).trim();
  const w = (p: string, s: string) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); };
  g("init", "-q", "-b", "main");
  w("server.js", `const http = require("node:http");\nconst side = ${JSON.stringify("base")};\nhttp.createServer((q, r) => r.end(side)).listen(Number(process.env.PORT), "127.0.0.1");\n`);
  w("src/app.js", "export const total = (xs) => xs.reduce((s, x) => s + x, 0);\n");
  w("src/util.js", "export const money = (n) => `LKR ${n}`;\n// helpers for money and nothing else\n");
  w("styles/site.css", ".btn { color: green; }\n");
  w("README.md", "# Fixture\n");
  w("pnpm-lock.yaml", "lockfileVersion: 9\n");
  g("add", "-A"); g("commit", "-q", "-m", "base");
  g("checkout", "-q", "-b", "css");
  w("styles/site.css", ".btn { color: teal; border-radius: 999px; }\n"); w("pnpm-lock.yaml", "lockfileVersion: 9\n# touched\n");
  g("commit", "-qam", "Restyle buttons");
  g("checkout", "-q", "main"); g("checkout", "-q", "-b", "docs");
  w("README.md", "# Fixture\n\nMore words.\n"); g("commit", "-qam", "Docs");
  g("checkout", "-q", "main"); g("checkout", "-q", "-b", "code");
  w("src/app.js", "export const total = (xs) => xs.reduce((s, x) => s + x);\n");
  w("server.js", readFileSync(join(dir, "server.js"), "utf8").replace('"base"', '"head"'));
  g("mv", "src/util.js", "src/money.js");
  w(".env", "SECRET=shh-do-not-read\n");
  g("add", "-A"); g("commit", "-qm", "Tidy totals");
  g("checkout", "-q", "main");
  return dir;
}
const repo = fixtureRepo();

test("pr: files are sorted into noise, docs, style and code", () => {
  for (const [p, c] of [["pnpm-lock.yaml", "noise"], ["dist/app.min.js", "noise"], ["src/a.test.ts", "noise"], [".github/workflows/ci.yml", "noise"],
    ["docs/guide.md", "docs"], ["LICENSE", "docs"], ["styles/x.scss", "style"], ["public/logo.png", "style"], ["fonts/a.woff2", "style"],
    ["src/server.js", "code"], ["app/page.tsx", "code"]] as const) assert.equal(classifyFile(p), c, p);
});

test("pr: the diff is read with renames, kinds and no secrets", async () => {
  assert.equal((await summarizeChange(repo, "main", "css")).kind, "style-only");
  assert.equal((await summarizeChange(repo, "main", "docs")).kind, "docs-only");
  const code = await summarizeChange(repo, "main", "code");
  assert.equal(code.kind, "code");
  assert.equal(code.head, "code");
  const files = await changedFiles(repo, "main", "code");
  const moved = files.find((f) => f.path === "src/money.js");
  assert.equal(moved?.status, "renamed");
  assert.equal(moved?.oldPath, "src/util.js");
  assert.ok(files.some((f) => f.path === "src/app.js" && f.status === "modified" && f.additions === 1 && f.deletions === 1));
  const diff = await diffText(repo, "main", "code");
  assert.match(diff, /reduce\(\(s, x\) => s \+ x\)/);
  assert.doesNotMatch(diff, /shh-do-not-read/, "secret files stay out of the diff");
  await assert.rejects(() => readAt(repo, "code", ".env"), /secrets/);
  const read = gitTools(repo, "main", "code").find((t) => t.name === "git.read")!;
  await assert.rejects(async () => read.run({ path: "../outside.txt", ref: "head" }, {} as never), /not a path inside/);
});

test("pr: refs and paths are checked before git sees them", () => {
  for (const bad of ["--upload-pack=x", "a..b", "main@{1}", "x;rm", ""]) assert.throws(() => checkRef(bad), bad);
  assert.equal(checkRef("feature/refunds-2"), "feature/refunds-2");
  for (const bad of ["/etc/passwd", "C:/x", "../x", "a/../../b", ".env", "config/.env.production", "certs/site.key", "demo-target/ANSWERS.md", "demo-target/scripts/verify-bugs.mjs"]) assert.throws(() => checkPath(bad), bad);
  assert.equal(checkPath("./.env.example"), ".env.example");
  assert.equal(checkPath("src\\app.js"), "src/app.js");
});

test("pr: preview targets may use one wildcard in the first host label, never wider", () => {
  const cfg: TripwireConfig = { name: "t", targets: [{ url: "https://*-myteam.vercel.app", env: "preview" }, { url: "http://127.0.0.1:4110", env: "preview" }] };
  assert.ok(checkUrl("https://pr-12-myteam.vercel.app/checkout", cfg).allowed);
  assert.ok(checkUrl("http://127.0.0.1:4110/", cfg).allowed);
  for (const no of ["https://-myteam.vercel.app/", "https://a.b-myteam.vercel.app/", "http://pr-1-myteam.vercel.app/", "https://pr-1-myteam.vercel.app:8443/", "https://pr-1-myteam.vercel.app.evil.com/", "https://evil.com/x-myteam.vercel.app", "http://127.0.0.1:4111/"]) {
    assert.equal(checkUrl(no, cfg).allowed, false, no);
  }
  assert.match(wildcardProblem({ url: "https://*.vercel.app", env: "preview" }) ?? "", /too wide/);
  assert.match(wildcardProblem({ url: "https://*-myteam.vercel.app", env: "staging" }) ?? "", /only preview/);
  assert.match(wildcardProblem({ url: "https://app.*.example.com", env: "preview" }) ?? "", /first part/);
  assert.match(wildcardProblem({ url: "https://*-x.example.com/path", env: "preview" }) ?? "", /no path/);
  assert.equal(wildcardProblem({ url: "https://*.myapp.example.com", env: "preview" }), null);
});

const ctx = { url: "http://127.0.0.1:4110", criticalFlows: ["book a court and pay", "log in"], cases: [{ id: "c1", name: "Book a court and pay", journey: "book and pay", tags: ["booking"], steps: [] }] as never[], knownTypes: ["smoke", "functional", "end-to-end", "regression", "cross-browser", "usability-accessibility", "reviewer", "recon", "payments"] };

test("pr: style-only and docs-only changes are planned in code; code changes need Change Impact", async () => {
  const css = fixedPlan(await summarizeChange(repo, "main", "css"), ctx)!;
  assert.deepEqual(css.agents.map((a) => a.type), ["cross-browser", "usability-accessibility"]);
  assert.equal(css.source, "code");
  assert.equal(css.risk, "Low");
  assert.deepEqual(css.allowedTypes, ["cross-browser", "usability-accessibility", "reviewer", "recon"]);
  assert.ok(css.agents[0].scope.every((s) => s.includes(ctx.url)));
  const docs = fixedPlan(await summarizeChange(repo, "main", "docs"), ctx)!;
  assert.deepEqual(docs.agents.map((a) => a.type), ["smoke"]);
  assert.equal(fixedPlan(await summarizeChange(repo, "main", "code"), ctx), null);
});

test("pr: Change Impact's plan keeps known testers only, adds Smoke first and matching regression cases", async () => {
  const s = await summarizeChange(repo, "main", "code");
  const impact = ChangeImpactOutput.parse({
    changedAreas: [{ file: "src/app.js", summary: "booking total now adds slots without a start value", features: ["booking"], risk: "High" }],
    risk: "High", riskReason: "Money maths changed.",
    recommendedPlan: [
      { agent: "functional", scope: ["/courts"], successCriteria: "totals match the slots" },
      { agent: "Functional", scope: ["/bookings"], successCriteria: ["booking list shows totals"] },
      { agent: "reviewer", scope: ["x"], successCriteria: "x" },
      { agent: "time-travel", scope: ["x"], successCriteria: "x" },
    ],
    fixHints: { "src/app.js": { features: ["booking"], functions: ["total"], check: "reduce has no initial value" } },
  });
  const plan = planFromImpact(s, impact, ctx);
  assert.deepEqual(plan.agents.map((a) => a.type), ["smoke", "functional", "regression"]);
  assert.deepEqual(plan.agents[1].scope, ["/courts", "/bookings"]);
  assert.equal(plan.source, "change-impact");
  assert.deepEqual(plan.regressionCases, ["Book a court and pay"]);
  assert.ok(plan.notes.some((n) => n.includes("time-travel")) && plan.notes.some((n) => n.includes("reviewer")));
  assert.ok(!plan.allowedTypes.includes("payments"));
  const fb = fallbackPlan(s, ctx, "model failed");
  assert.equal(fb.risk, "High");
  assert.deepEqual(fb.agents.map((a) => a.type).slice(0, 3), ["smoke", "functional", "end-to-end"]);
});

const b = (id: string, severity: string, extra: Record<string, string> = {}) => ({ id, title: id, severity, type: "bug", ...extra });

test("pr: the verdict counts only bugs this change introduced", () => {
  assert.equal(prVerdict([], { finished: true }).verdict, "PASS");
  assert.equal(prVerdict([b("F-1", "Medium")], { finished: true }).verdict, "WARN");
  assert.equal(prVerdict([b("F-1", "High", { onBase: "does not reproduce" })], { finished: true }).verdict, "FAIL");
  const old = prVerdict([b("F-1", "Critical", { onBase: "reproduces" }), b("F-2", "High", { duplicateOf: "F-1" })], { finished: true });
  assert.equal(old.verdict, "PASS");
  assert.equal(old.onBase.length, 1);
  assert.match(old.notes.join(" "), /already on the base branch/);
  const unchecked = prVerdict([b("F-1", "High")], { finished: true });
  assert.equal(unchecked.verdict, "FAIL");
  assert.match(unchecked.notes.join(" "), /not checked on the base build/);
  assert.equal(prVerdict([b("F-1", "Low")], { finished: false }).verdict, "INCOMPLETE");
  assert.equal(prVerdict([b("F-1", "High")], { finished: false }).verdict, "FAIL", "a proven FAIL beats an unfinished run");
  assert.equal(prVerdict([{ id: "O-1", title: "o", type: "observation" }], { finished: true }).verdict, "PASS");
});

test("pr: only the Reviewer or the Lead can say a bug was already on base", () => {
  const root = mkdtempSync(join(tmpdir(), "tw-pr-board-"));
  const dir = newRun(root, { kind: "pr" });
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "x.png"), "png");
  const f = { type: "bug", title: "Mobile menu hidden", page: "/", severity: "High", priority: "P1", stepsToReproduce: ["Open / at 375px"], expected: "Menu", actual: "None", evidence: [{ kind: "screenshot", path: "evidence/x.png" }] };
  postFinding(dir, { ...f, agent: "usability-1", onBase: "reproduces" });
  assert.equal(boardState(dir)[0].onBase, undefined, "a tester cannot mark its own bug as old");
  postFinding(dir, { ...f, agent: "reviewer-1", updates: "F-001", reviewedBy: "reviewer-1", onBase: "reproduces" });
  assert.equal(boardState(dir)[0].onBase, "reproduces");
});

test("pr: the app under test gets no Tripwire keys", () => {
  const env = buildEnv(4110, { PATH: "/bin", ANTHROPIC_API_KEY: "k", GITHUB_TOKEN: "t", TRIPWIRE_TEST_ACCOUNTS: "[]", STRIPE_SECRET: "s", DB_PASSWORD: "p", NODE_ENV: "test" } as NodeJS.ProcessEnv);
  assert.deepEqual(Object.keys(env).sort(), ["NODE_ENV", "PATH", "PORT"]);
  assert.equal(env.PORT, "4110");
});

test("pr: both branches build side by side, then stop and leave nothing behind", { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "tw-pr-root-"));
  const cfg: TripwireConfig = {
    name: "fixture", criticalFlows: ["open the home page"],
    targets: [{ url: "http://127.0.0.1:4187", env: "preview" }, { url: "http://127.0.0.1:4188", env: "preview" }],
    local: { start: "node server.js", port: 4187, prPorts: [4187, 4188], startTimeoutSec: 20 },
  };
  const prep = await preparePr({ root, cfg, repo, base: "main", head: "code", mode: "claude-code" });
  try {
  assert.equal(prep.info.headUrl, "http://127.0.0.1:4187");
  assert.equal(prep.info.baseUrl, "http://127.0.0.1:4188");
  assert.equal(await (await fetch(prep.info.headUrl)).text(), "head");
  assert.equal(await (await fetch(prep.info.baseUrl!)).text(), "base");
  assert.equal(prep.plan, null, "a code change waits for Change Impact");
  const run = JSON.parse(readFileSync(join(prep.dir, "run.json"), "utf8"));
  assert.equal(run.kind, "pr");
  assert.equal(run.pr.head, "code");
  const worktrees = readBuilds(prep.dir)!.sides.map((s) => s.dir!);
  assert.ok(worktrees.every((d) => existsSync(d)));

  // A finding from the head, the board's verdict and the comment.
  mkdirSync(join(prep.dir, "evidence"), { recursive: true });
  writeFileSync(join(prep.dir, "evidence", "total.png"), "png");
  postFinding(prep.dir, { type: "bug", agent: "functional-1", title: "Total shows | NaN for @everyone", page: "/bookings", severity: "High", priority: "P1", stepsToReproduce: ["Book two slots"], expected: "LKR 5,000", actual: "LKR NaN", evidence: [{ kind: "screenshot", path: "evidence/total.png" }] });
  writeFileSync(join(prep.dir, "run.json"), JSON.stringify({ ...run, verdict: "FAIL", status: "finished" }));
  const comment = renderPrComment(prep.dir, { reportUrl: "https://example.test/actions/1" });
  assert.ok(comment.startsWith(COMMENT_MARKER));
  assert.match(comment, /Tripwire QA: FAIL/);
  assert.match(comment, /New in this change/);
  assert.match(comment, /\\\|/, "pipes in titles are escaped so the table holds");
  assert.doesNotMatch(comment, /(^|[^\u200b])@everyone/, "mentions are neutralised");

  const done = await finishPr(prep.dir);
  assert.equal(done.verdict, "FAIL");
  assert.equal(done.check.conclusion, "failure");
  assert.ok(existsSync(join(prep.dir, "pr-comment.md")) && existsSync(join(prep.dir, "pr-result.json")));
  assert.equal(await portInUse(4187), false);
  assert.equal(await portInUse(4188), false);
  assert.ok(worktrees.every((d) => !existsSync(d)), "worktrees removed");
  assert.deepEqual(await stopBuilds(prep.dir), { stopped: 0, removed: 0 }, "stopping twice is harmless");
  } finally { await stopBuilds(prep.dir); }
});

test("pr: a URL outside the allowlist stops prepare with a fix", async () => {
  const root = mkdtempSync(join(tmpdir(), "tw-pr-root-"));
  const cfg: TripwireConfig = { name: "fixture", targets: [{ url: "http://127.0.0.1:4187", env: "preview" }] };
  await assert.rejects(() => preparePr({ root, cfg, repo, base: "main", head: "css", headUrl: "http://127.0.0.1:9999", mode: "claude-code" }), /not an allowed target.*Add it to targets/);
});
