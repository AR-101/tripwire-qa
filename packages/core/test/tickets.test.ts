// Ticket push: Jira (against the stand-in) and an MCP tracker (the lab tracker over stdio).
// One issue per confirmed bug, attachments uploaded once, no duplicates on a second push, even
// with the ledger deleted, and a push that stopped half way finishes without a second issue.
// Also REA's guard: a page off the allowlist is refused before REA is ever called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeJira } from "@tripwire/jira/fake";
import { postFinding } from "../src/board.ts";
import { Guard } from "../src/safety.ts";
import { pushTickets, pushableBugs } from "../src/tickets/push.ts";
import { ledgerFile, readLedger } from "../src/tickets/ledger.ts";
import { ticketAdf, ticketDoc, ticketMarkdown } from "../src/tickets/doc.ts";
import { checkJira, jiraSink, resolveJira } from "../src/tickets/jira.ts";
import { extractTicket, fillTemplate, notifyRun, suggestArgs, withMcpSink } from "../src/tickets/mcp.ts";
import { McpConnection } from "../src/mcp/client.ts";
import { collectBugs } from "../src/bugfile.ts";
import { reaTools, summarizeInspection } from "../src/tools/rea.ts";
import type { TripwireConfig } from "../src/config.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const EMAIL = "lab@tripwire.test";
const TOKEN = "lab-token-not-real";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 3)]);

/** tmp/tripwire-runs/<id> with two bugs (one already on base), a duplicate and an observation. */
function runFolder() {
  const base = mkdtempSync(join(tmpdir(), "tripwire-tickets-"));
  const dir = join(base, "tripwire-runs", "2026-11-21T10-00-00");
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id: "2026-11-21T10-00-00", project: "Courtside (demo)", kind: "pr", status: "finished", verdict: "FAIL" }));
  writeFileSync(join(dir, "evidence", "e2e-1-total.png"), PNG);
  writeFileSync(join(dir, "evidence", "api-1-refund.json"), JSON.stringify({ status: 200, body: { refund: null } }));
  writeFileSync(join(dir, "evidence", "big.png"), Buffer.alloc(2 * 1024 * 1024, 1));
  const bug = { agent: "end-to-end-1", type: "bug", priority: "P1", stepsToReproduce: ["1. Log in as Test User A", "Book two slots", "Open My bookings"], expected: "Total LKR 5,000", actual: "Total LKR NaN" };
  postFinding(dir, { ...bug, title: "Booking total shows LKR NaN", severity: "Critical", page: "/bookings", evidence: [{ kind: "screenshot", path: "evidence/e2e-1-total.png", caption: "NaN total" }, { kind: "screenshot", path: "evidence/big.png" }] });
  postFinding(dir, { ...bug, agent: "api-1", title: "Cancel API returns a null refund", severity: "High", page: "/api/bookings/:id/cancel", evidence: [{ kind: "http", path: "evidence/api-1-refund.json" }] });
  postFinding(dir, { ...bug, agent: "payments-1", title: "Partial cancel refunds the whole booking", severity: "High", page: "/bookings", evidence: [{ kind: "screenshot", path: "evidence/e2e-1-total.png" }] });
  postFinding(dir, { updates: "F-003", agent: "reviewer-1", reviewedBy: "reviewer-1", onBase: "reproduces" });
  postFinding(dir, { ...bug, agent: "smoke-1", title: "Booking total shows LKR NaN", severity: "Critical", page: "/bookings", evidence: [{ kind: "screenshot", path: "evidence/e2e-1-total.png" }] });
  postFinding(dir, { agent: "usability-1", type: "observation", title: "Button labels are vague on mobile", evidence: [] });
  return dir;
}

const cfg = (over: Partial<TripwireConfig> = {}): TripwireConfig => ({ name: "t", targets: [{ url: "http://127.0.0.1:4100", env: "staging" }], jira: { project: "qa", maxAttachmentMb: 1 }, ...over });
const env = (url: string) => ({ JIRA_SITE: url, JIRA_EMAIL: EMAIL, JIRA_API_TOKEN: TOKEN });

test("which bugs: confirmed only, duplicates out, already-on-base out with onlyNew", () => {
  const dir = runFolder();
  assert.deepEqual(pushableBugs(dir).map((b) => b.finding.id), ["F-001", "F-002", "F-003"]);
  assert.deepEqual(pushableBugs(dir, { onlyNew: true }).map((b) => b.finding.id), ["F-001", "F-002"]);
  assert.deepEqual(pushableBugs(dir, { feedback: { "F-002": { verdict: "not_a_bug" } } }).map((b) => b.finding.id), ["F-001", "F-003"]);
});

test("ticket body: ADF has no empty text, Markdown carries the Tripwire ID, the big file is skipped", () => {
  const dir = runFolder();
  const b = collectBugs(dir)[0];
  const d = ticketDoc(b, dir, "2026-11-21T10-00-00", { maxBytes: 1024 * 1024 });
  assert.equal(d.marker, `tw-${b.finding.hash}`);
  assert.deepEqual(d.files.map((f) => f.name), ["e2e-1-total.png"]);
  assert.match(d.skippedFiles[0].reason, /over the 1 MB limit/);
  assert.deepEqual(d.steps, ["Log in as Test User A", "Book two slots", "Open My bookings"]);
  const adf = ticketAdf(d);
  assert.equal(adf.type, "doc");
  const texts: string[] = [];
  const walk = (n: any) => { if (n?.type === "text") texts.push(n.text); for (const c of n?.content ?? []) walk(c); };
  walk(adf);
  assert.ok(texts.every((t) => t.length > 0));
  assert.ok(texts.some((t) => t.includes(d.marker)));
  assert.match(ticketMarkdown(d), new RegExp(`Tripwire ID: ${d.marker}`));
});

test("Jira: first push files 3 issues with attachments, second files none, nor does one after the ledger is lost", async () => {
  const dir = runFolder();
  const fake = await startFakeJira({ email: EMAIL, token: TOKEN });
  try {
    const s = resolveJira(cfg(), env(fake.url));
    assert.equal(s.project, "QA");
    assert.equal(s.sources.token, ".env");
    const check = await checkJira(s);
    assert.ok(check.ok, check.problems.join("; "));

    const dry = await pushTickets(dir, jiraSink(s), { dryRun: true });
    assert.deepEqual(dry.items.map((i) => i.action), ["would-create", "would-create", "would-create"]);
    assert.equal(fake.state.issues.length, 0);

    const first = await pushTickets(dir, jiraSink(s), { maxAttachmentMb: 1 });
    assert.equal(first.created, 3);
    assert.equal(fake.state.issues.length, 3);
    const [crit] = fake.state.issues;
    assert.equal(crit.fields.priority, "Highest");
    assert.ok(crit.fields.labels.includes("tripwire") && crit.fields.labels.some((l) => /^tripwire-[0-9a-f]{10}$/.test(l)));
    assert.deepEqual(crit.fields.attachment.map((a) => a.filename), ["e2e-1-total.png"]);
    assert.equal(crit.fields.attachment[0].sha256, createHash("sha256").update(PNG).digest("hex"));
    assert.equal(fake.state.issues[1].fields.attachment[0].filename, "api-1-refund.json");
    assert.ok(first.items[0].skippedFiles.some((f) => f.path === "evidence/big.png"));

    const second = await pushTickets(dir, jiraSink(s), { maxAttachmentMb: 1 });
    assert.equal(second.created, 0);
    assert.equal(second.existing, 3);
    assert.equal(fake.state.issues.length, 3);

    rmSync(ledgerFile(dir));
    const third = await pushTickets(dir, jiraSink(s), { maxAttachmentMb: 1 });
    assert.equal(third.created, 0);
    assert.equal(third.linked, 3);
    assert.equal(fake.state.issues.length, 3);
    assert.equal(fake.state.issues[0].fields.attachment.length, 1, "no second upload of the same file");
    assert.deepEqual(Object.values(readLedger(dir).links).map((l) => l.key).sort(), ["QA-1", "QA-2", "QA-3"]);
  } finally { await fake.close(); }
});

test("Jira: no Priority on the screen files anyway with a note; a failed upload finishes on the next push", async () => {
  const dir = runFolder();
  const fake = await startFakeJira({ email: EMAIL, token: TOKEN, refusePriority: true, failAttachments: 1 });
  try {
    const s = resolveJira(cfg(), env(fake.url));
    const first = await pushTickets(dir, jiraSink(s), { findings: ["F-001"], maxAttachmentMb: 1 });
    assert.equal(first.created, 1);
    assert.match(first.items[0].notes.join(" "), /priority not set/);
    assert.match(first.items[0].notes.join(" "), /still to upload/);
    assert.equal(fake.state.issues[0].fields.attachment.length, 0);
    const again = await pushTickets(dir, jiraSink(s), { findings: ["F-001"], maxAttachmentMb: 1 });
    assert.equal(again.created, 0);
    assert.deepEqual(again.items[0].attached, ["e2e-1-total.png"]);
    assert.equal(fake.state.issues.length, 1);
    assert.equal(fake.state.issues[0].fields.attachment.length, 1);
    await assert.rejects(pushTickets(dir, jiraSink(s), { findings: ["F-004"] }), /Not a confirmed bug/);
  } finally { await fake.close(); }
});

test("templates: fields filled, unknown fields refused, args suggested from a schema, keys read back", () => {
  assert.deepEqual(fillTemplate({ t: "{{title}}!", n: [1, "{{ runId }}"] }, { title: "Hi", runId: "r1" }), { t: "Hi!", n: [1, "r1"] });
  assert.throws(() => fillTemplate({ t: "{{nope}}" }, { title: "x" }), /unknown template field \{\{nope\}\}/);
  const s = suggestArgs({ name: "create_issue", description: "", inputSchema: { type: "object", properties: { title: { type: "string" }, description: { type: "string" }, teamId: { type: "string" }, priority: { type: "number" } }, required: ["title", "teamId"] } }, "create");
  assert.deepEqual(s.args, { title: "{{title}}", description: "{{body}}", teamId: "" });
  assert.deepEqual(s.needs, ["teamId"]);
  assert.deepEqual(extractTicket({ text: "Created ENG-42: Booking total", structured: undefined }), { key: "ENG-42", url: undefined });
  assert.deepEqual(extractTicket({ text: "", structured: { issue: { identifier: "LIN-7", url: "https://linear.app/x/issue/LIN-7" } } }), { key: "LIN-7", url: "https://linear.app/x/issue/LIN-7" });
  assert.equal(extractTicket({ text: "Opened issue #12 https://github.com/o/r/issues/12." }).url, "https://github.com/o/r/issues/12");
});

test("MCP: the lab tracker files tickets over stdio, finds them again by Tripwire ID, and takes a run summary", async () => {
  const dir = runFolder();
  const state = join(mkdtempSync(join(tmpdir(), "tripwire-tracker-")), "tracker.json");
  const server = {
    command: process.execPath, args: [join(ROOT, "scripts", "mcp-lab-tracker.mjs")], env: { MCP_LAB_TRACKER_STATE: state },
    tickets: { create: { tool: "create_issue", args: { title: "{{title}}", description: "{{body}}", labels: ["tripwire"] } }, search: { tool: "search_issues", args: { query: "{{marker}}" } } },
    notify: { tool: "post_message", args: { channel: "#qa", text: "{{summary}}" } },
  };
  const tools = await (async () => { const c = await McpConnection.open("tracker", server, { root: ROOT }); try { return await c.tools(); } finally { await c.close(); } })();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["create_issue", "post_message", "search_issues"]);
  assert.deepEqual(suggestArgs(tools.find((t) => t.name === "create_issue")!, "create").args, { title: "{{title}}", description: "{{body}}" });

  const first = await withMcpSink("tracker", server, ROOT, (s) => pushTickets(dir, s));
  assert.equal(first.created, 3);
  assert.deepEqual(first.items.map((i) => i.key), ["LAB-1", "LAB-2", "LAB-3"]);
  const again = await withMcpSink("tracker", server, ROOT, (s) => pushTickets(dir, s));
  assert.equal(again.existing, 3);
  rmSync(ledgerFile(dir));
  const relinked = await withMcpSink("tracker", server, ROOT, (s) => pushTickets(dir, s));
  assert.equal(relinked.created, 0);
  assert.equal(relinked.linked, 3);
  const saved = JSON.parse(readFileSync(state, "utf8"));
  assert.equal(saved.issues.length, 3);
  assert.match(saved.issues[0].description, /Tripwire ID: tw-[0-9a-f]{10}/);

  const n = await notifyRun(dir, "tracker", server, ROOT);
  assert.match(n.text, /FAIL/);
  assert.equal(JSON.parse(readFileSync(state, "utf8")).messages[0].channel, "#qa");
});

test("MCP: a server that needs an env value says which one, never the value", async () => {
  await assert.rejects(McpConnection.open("x", { command: "node", args: ["-e", "0"], env: { TOKEN: "env:TRIPWIRE_TEST_UNSET_VAR" } }), /TRIPWIRE_TEST_UNSET_VAR/);
  await assert.rejects(McpConnection.open("x", { url: "http://example.com/mcp" }), /must be https/);
});

test("REA: off-allowlist pages and pages without the DevTools port are refused before REA is called", async () => {
  const calls: string[] = [];
  const c = cfg();
  const ctx: any = {
    agentId: "recon-1", root: ROOT, runDir: runFolder(), cfg: c, guard: new Guard(c),
    kill: { check() {}, register() { return () => {}; } },
    rea: { async call(tool: string) { calls.push(tool); return { isError: false, text: "{}", raw: {} }; } },
    browser: { name: "chromium", devtoolsPort: 9, page: { url: () => "https://evil.example/", context: () => ({}) } },
  };
  const inspect = reaTools.find((t) => t.name === "rea.inspect_page")!;
  await assert.rejects(inspect.run({}, ctx), /BLOCKED|not allowed|allowlist/i);
  ctx.browser = { name: "firefox", devtoolsPort: undefined, page: { url: () => "http://127.0.0.1:4100/" } };
  await assert.rejects(inspect.run({}, ctx), /Chromium session/);
  ctx.browser = { name: "chromium" };
  await assert.rejects(inspect.run({}, ctx), /No page is open/);
  assert.deepEqual(calls, []);
  const s = summarizeInspection({ normalized_result: { target: { url: "http://127.0.0.1:4100/", title: "Book" }, metadata: { dom_urls: [{ url: "http://127.0.0.1:4100/bookings" }, { url: "https://cdn.example/x.js" }] }, storage: { local_storage_keys: ["cart"] } } }, "evidence/rea/x.json");
  assert.deepEqual(s.links, ["http://127.0.0.1:4100/bookings", "https://cdn.example/x.js"]);
  assert.deepEqual(s.otherOrigins, ["https://cdn.example"]);
  assert.deepEqual(s.storage?.localStorageKeys, ["cart"]);
  assert.ok(existsSync(ROOT));
});
