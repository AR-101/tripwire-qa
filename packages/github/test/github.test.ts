// The GitHub client against the local stand-in API: one comment updated in place, check runs,
// preview URLs from deployments, statuses and bot comments, and bad tokens.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { GitHub, GitHubError, repositoryFromRemote, startFakeGitHub } from "../src/index.ts";

const COMMENT_MARKER = "<!-- tripwire-qa -->";
const fake = await startFakeGitHub({
  token: "t0ken",
  seed: {
    pulls: { "7": { number: 7, title: "Tidy booking creation", body: "", html_url: "https://github.com/o/r/pull/7", user: { login: "dev" }, base: { ref: "main", sha: "a".repeat(40), repo: { full_name: "o/r" } }, head: { ref: "tidy", sha: "b".repeat(40), repo: { full_name: "o/r" } } } },
    comments: [{ id: 1, issue: 8, body: "Preview ready: https://courtside-git-tidy-team.vercel.app (inspect https://vercel.com/team/x)", user: { login: "vercel[bot]", type: "Bot" }, html_url: "", created_at: "", updated_at: "" }],
    deployments: [{ id: 50, sha: "c".repeat(40), environment: "Preview", created_at: "2026-11-20T10:00:00Z" }],
    deploymentStatuses: { 50: [{ state: "pending" }, { state: "success", environment_url: "https://courtside-abc-team.vercel.app" }] },
    statuses: { ["d".repeat(40)]: [{ state: "success", context: "netlify/courtside/deploy-preview", target_url: "https://deploy-preview-9--courtside.netlify.app" }] },
  },
});
after(() => fake.close());
const gh = new GitHub({ token: "t0ken", repository: "o/r", apiUrl: fake.url });

test("github: reads a pull request", async () => {
  const p = await gh.pull(7);
  assert.equal(p.head, "tidy");
  assert.equal(p.baseSha, "a".repeat(40));
  assert.equal(p.fork, false);
});

test("github: one Tripwire comment per PR, updated in place", async () => {
  const first = await gh.upsertComment(7, `${COMMENT_MARKER}\n### Tripwire QA: FAIL`);
  assert.equal(first.action, "created");
  const second = await gh.upsertComment(7, `${COMMENT_MARKER}\n### Tripwire QA: PASS`);
  assert.equal(second.action, "updated");
  assert.equal(second.id, first.id);
  const mine = fake.state.comments.filter((c) => c.issue === 7);
  assert.equal(mine.length, 1);
  assert.match(mine[0].body, /PASS/);
  const third = await gh.upsertComment(7, "no marker given");
  assert.equal(third.id, first.id, "the marker is added when missing, so it still updates");
});

test("github: the check run starts in progress and completes with the verdict", async () => {
  const id = await gh.startCheck("b".repeat(40), { detailsUrl: "https://github.com/o/r/actions/runs/1" });
  assert.equal(fake.state.checkRuns.find((c) => c.id === id)?.status, "in_progress");
  await gh.completeCheck(id, { conclusion: "failure", title: "FAIL: 1 new High bug", summary: "x".repeat(70_000) });
  const c = fake.state.checkRuns.find((x) => x.id === id)!;
  assert.equal(c.status, "completed");
  assert.equal(c.conclusion, "failure");
  assert.equal(c.output.summary.length, 65_000, "summaries are cut to GitHub's limit");
});

test("github: preview URLs come from deployments, statuses or bot comments", async () => {
  assert.equal(await gh.findPreview("vercel", "c".repeat(40)), "https://courtside-abc-team.vercel.app");
  assert.equal(await gh.findPreview("netlify", "d".repeat(40)), "https://deploy-preview-9--courtside.netlify.app");
  assert.equal(await gh.findPreview("vercel", "e".repeat(40), 8), "https://courtside-git-tidy-team.vercel.app", "falls back to the bot comment");
  assert.equal(await gh.findPreview("vercel", "e".repeat(40)), null, "nothing yet");
});

test("github: a bad token is a clear error and never echoed", async () => {
  const bad = new GitHub({ token: "wrong-secret", repository: "o/r", apiUrl: fake.url });
  await assert.rejects(() => bad.pull(7), (e: unknown) => e instanceof GitHubError && /401|credentials/i.test(e.message) && !e.message.includes("wrong-secret"));
  assert.ok(fake.requests.every((r) => !JSON.stringify(r).includes("t0ken")), "the stand-in never logs the token");
});

test("github: repository names from remotes", () => {
  assert.equal(repositoryFromRemote("git@github.com:tripwire-lab/courtside.git"), "tripwire-lab/courtside");
  assert.equal(repositoryFromRemote("https://github.com/tripwire-lab/courtside"), "tripwire-lab/courtside");
  assert.equal(repositoryFromRemote("https://github.example.com/team/app.git"), "team/app", "GitHub Enterprise hosts work too");
  assert.equal(repositoryFromRemote("not a remote"), null);
});
