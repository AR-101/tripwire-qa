// The Jira client against the stand-in Jira: auth, label search, issue creation, attachment bytes,
// errors, retries, and the rule that the token never leaves for anywhere but the site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Jira, JiraError, jqlString, safeLabel, siteOrigin, jiraFromEnv } from "../src/index.ts";
import { startFakeJira } from "../src/fake.ts";

const EMAIL = "lab@tripwire.test";
const TOKEN = "lab-token-not-real";
const doc = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

test("site: https only, http only on this computer, no credentials in the URL", () => {
  assert.equal(siteOrigin("https://team.atlassian.net/jira/software"), "https://team.atlassian.net");
  assert.equal(siteOrigin("http://127.0.0.1:4791"), "http://127.0.0.1:4791");
  assert.throws(() => siteOrigin("http://team.atlassian.net"), /must be https/);
  assert.throws(() => siteOrigin("https://me:secret@team.atlassian.net"), /not in the site URL/);
  assert.throws(() => siteOrigin(""), /No Jira site/);
  assert.throws(() => new Jira({ site: "https://x.atlassian.net", email: EMAIL, token: "" }), /No Jira API token/);
  assert.equal(jiraFromEnv({}), null);
  assert.equal(safeLabel("tripwire qa/run 1"), "tripwire-qarun-1");
  assert.equal(jqlString('a "b" \\c'), '"a \\"b\\" \\\\c"');
});

test("create, find by label, attach: bytes arrive intact and the token is never logged", async () => {
  const logFile = join(mkdtempSync(join(tmpdir(), "tripwire-jira-")), "log.jsonl");
  const fake = await startFakeJira({ email: EMAIL, token: TOKEN, logFile });
  try {
    const j = new Jira({ site: fake.url, email: EMAIL, token: TOKEN });
    assert.equal((await j.myself()).displayName, "Tripwire lab");
    const p = await j.project("QA");
    assert.deepEqual(p.issueTypes.filter((t) => !t.subtask).map((t) => t.name), ["Bug", "Task"]);
    assert.ok((await j.priorities()).some((x) => x.name === "Highest"));

    assert.deepEqual(await j.findByLabel("QA", "tripwire-abc"), []);
    const made = await j.createIssue({ project: { key: "QA" }, issuetype: { name: "Bug" }, summary: "Refund total is wrong", description: doc("hello"), labels: ["tripwire", "tripwire-abc"], priority: { name: "High" } });
    assert.equal(made.key, "QA-1");
    assert.equal(made.url, `${fake.url}/browse/QA-1`);
    const found = await j.findByLabel("QA", "tripwire-abc");
    assert.equal(found.length, 1);
    assert.equal(found[0].key, "QA-1");

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(5000, 9)]);
    await j.attach("QA-1", { name: "shot.png", data: png, type: "image/png" });
    const att = await j.attachments("QA-1");
    assert.equal(att.length, 1);
    assert.equal(att[0].filename, "shot.png");
    assert.equal(att[0].size, png.length);
    assert.equal(fake.state.issues[0].fields.attachment[0].sha256, createHash("sha256").update(png).digest("hex"));

    const log = readFileSync(logFile, "utf8");
    assert.ok(!log.includes(TOKEN), "token not in the log");
    assert.ok(!log.includes(Buffer.from(`${EMAIL}:${TOKEN}`).toString("base64")), "basic auth not in the log");
    assert.ok(fake.requests.every((r) => r.authorized));
  } finally { await fake.close(); }
});

test("errors: wrong token is 401, field errors come back by name, unknown project is 404", async () => {
  const fake = await startFakeJira({ email: EMAIL, token: TOKEN, refusePriority: true });
  try {
    const bad = new Jira({ site: fake.url, email: EMAIL, token: "wrong" });
    await assert.rejects(bad.myself(), (e: unknown) => e instanceof JiraError && e.status === 401);
    const j = new Jira({ site: fake.url, email: EMAIL, token: TOKEN });
    await assert.rejects(j.project("NOPE"), (e: unknown) => e instanceof JiraError && e.status === 404 && /NOPE/.test(e.message));
    await assert.rejects(
      j.createIssue({ project: { key: "QA" }, issuetype: { name: "Bug" }, summary: "x", description: doc("x"), priority: { name: "High" } }),
      (e: unknown) => e instanceof JiraError && e.status === 400 && /cannot be set/.test(e.fields.priority ?? ""),
    );
    await assert.rejects(
      j.createIssue({ project: { key: "QA" }, issuetype: { name: "Epic" }, summary: "x" }),
      (e: unknown) => e instanceof JiraError && !!e.fields.issuetype,
    );
  } finally { await fake.close(); }
});

test("429 is retried after Retry-After, then the answer comes through", async () => {
  let calls = 0;
  const f: typeof fetch = async () => {
    calls++;
    if (calls === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
    return new Response(JSON.stringify({ accountId: "a", displayName: "Lab" }), { status: 200 });
  };
  const j = new Jira({ site: "https://team.atlassian.net", email: EMAIL, token: TOKEN, fetch: f });
  assert.equal((await j.myself()).displayName, "Lab");
  assert.equal(calls, 2);
});
