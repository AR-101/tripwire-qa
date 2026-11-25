// Tripwire as a connector, end to end: a real MCP client starts `tripwire mcp serve`, runs the
// quick check on a small local site and reads back the bugs and the fix prompt. No model anywhere.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { siteCheck, fixPrompt, loadConfig, CONNECTOR_TOOLS, connectorConfig, installConnector, removeConnector, verifyConnector } from "../src/index.ts";

// 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const HOME = `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Welcome</h1>
  <a href="/about.html">About us</a> <a href="/gone.html">Old offer</a> <a href="/index.html">Home</a> <a href="https://example.com/x">Elsewhere</a>
  <img src="/ok.png" alt="A product"><img src="/lost.png" alt="A lost picture"></main></body></html>`;
const ABOUT = `<!doctype html><html lang="en"><head><title>About</title></head><body><main><h1>About</h1><img src="/ok.png"><a href="/">Home</a></main></body></html>`;

/** strict: unknown addresses get a 404. soft: unknown addresses get the home page with status 200. */
function site(mode: "strict" | "soft") {
  return createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/ok.png") { res.writeHead(200, { "content-type": "image/png" }); return res.end(PNG); }
    // Like a dev server: "/" is served with a small extra the fallback copy does not have.
    if (path === "/") { res.writeHead(200, { "content-type": "text/html" }); return res.end(`${HOME}<!-- served for / -->`); }
    if (path === "/index.html") { res.writeHead(200, { "content-type": "text/html" }); return res.end(HOME); }
    if (path === "/about.html") { res.writeHead(200, { "content-type": "text/html" }); return res.end(ABOUT); }
    if (mode === "soft") { res.writeHead(200, { "content-type": "text/html" }); return res.end(HOME); }
    res.writeHead(404, { "content-type": "text/plain" }); res.end("not found");
  });
}
let strict: Server, soft: Server;
let strictUrl = "", softUrl = "";
const listen = (s: Server) => new Promise<string>((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(s.address() as { port: number }).port}`)));
before(async () => { strict = site("strict"); soft = site("soft"); strictUrl = await listen(strict); softUrl = await listen(soft); });
after(() => { strict.close(); soft.close(); });

function project(url: string) {
  const root = mkdtempSync(join(tmpdir(), "tw-connector-"));
  writeFileSync(join(root, "tripwire.config.ts"), `export default { name: "Connector test", targets: [{ url: ${JSON.stringify(url)}, env: "staging" }], rateLimitPerSecond: 50 };\n`);
  return root;
}

test("quick check: finds the dead link, the broken image and the missing alt text, with evidence, and no model", { timeout: 180_000 }, async () => {
  const root = project(strictUrl);
  const r = await siteCheck({ root, cfg: await loadConfig(root), maxPages: 5 });
  assert.deepEqual(r.pages.map((p) => new URL(p.url).pathname).sort(), ["/", "/about.html", "/index.html"]);
  const titles = r.findings.map((f) => f.title);
  assert.ok(titles.some((t) => /Link to \/gone\.html leads to a page that is not there/.test(t)), titles.join(" | "));
  assert.ok(titles.some((t) => /1 image does not show on \//.test(t)), titles.join(" | "));
  assert.ok(titles.some((t) => /^Accessibility: Images must have/.test(t)), titles.join(" | "));
  assert.ok(!titles.some((t) => /example\.com|index\.html leads/.test(t)), "links off the site and the home page are not findings");
  assert.equal(r.verdict, "Ready with risks");
  assert.ok(existsSync(join(r.dir, "report.md")));
  const fp = fixPrompt(r.dir);
  assert.ok(fp.bugs >= 3);
  assert.match(fp.prompt, /### F-\d{3}: Link to \/gone\.html/);
  assert.match(fp.prompt, /The server answers 404\./);
  assert.match(fp.prompt, /do not invent it/);
  assert.match(fp.prompt, /Evidence files on this computer:/);
  assert.equal(fixPrompt(r.dir, { ids: ["F-999"] }).bugs, 0);
});

test("quick check: a server that answers every unknown address with the home page still gets its dead link found", { timeout: 180_000 }, async () => {
  const root = project(softUrl);
  const r = await siteCheck({ root, cfg: await loadConfig(root), maxPages: 2, phone: false });
  const titles = r.findings.map((f) => f.title);
  assert.ok(titles.some((t) => /Link to \/gone\.html/.test(t)), titles.join(" | "));
  assert.ok(!titles.some((t) => /index\.html/.test(t)), "the home page's own address is not a dead link");
  const dead = fixPrompt(r.dir).prompt;
  assert.match(dead, /answers 200 with the same page it gives for any unknown address/);
});

test("connector: an MCP client runs a check and reads the bugs and the fix prompt over stdio", { timeout: 240_000 }, async () => {
  const root = project(strictUrl);
  const cli = fileURLToPath(new URL("../../cli/src/index.ts", import.meta.url));
  const cfg = connectorConfig(root, cli).mcpServers.tripwire;
  assert.deepEqual(cfg.args.slice(1), ["mcp", "serve"]);
  const transport = new StdioClientTransport({ command: process.execPath, args: cfg.args, env: { ...process.env, ...cfg.env } as Record<string, string>, stderr: "ignore" });
  const client = new Client({ name: "connector-test", version: "1.0.0" });
  await client.connect(transport);
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(tools, [...CONNECTOR_TOOLS].sort());
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 200_000 });
      return { error: !!r.isError, text: (r.content as { text: string }[])[0].text };
    };
    const status = JSON.parse((await call("tripwire_status")).text);
    assert.equal(status.project, "Connector test");
    assert.equal(status.targets[0].url, strictUrl);

    const blocked = await call("tripwire_check_site", { url: "https://example.com/" });
    assert.equal(blocked.error, true);
    assert.match(blocked.text, /allowlist|not in/i);

    const check = JSON.parse((await call("tripwire_check_site", { maxPages: 3, phone: false })).text);
    assert.equal(check.verdict, "Ready with risks");
    assert.match(check.next, /tripwire_fix_prompt/);

    const runs = JSON.parse((await call("tripwire_list_runs")).text).runs;
    assert.equal(runs[0].runId, check.runId);
    assert.equal(runs[0].kind, "check");

    const bugs = JSON.parse((await call("tripwire_list_bugs")).text).bugs as { id: string; title: string }[];
    const dead = bugs.find((b) => /gone\.html/.test(b.title))!;
    assert.ok(dead, JSON.stringify(bugs));
    const bug = JSON.parse((await call("tripwire_get_bug", { id: dead.id })).text);
    assert.equal(bug.expected, "The link opens its own page.");
    assert.ok(bug.evidence.length >= 1 && existsSync(bug.evidence[0].file));
    assert.match(bug.fixGuide.whereToLook, /gone\.html/);

    const prompt = (await call("tripwire_fix_prompt", { ids: [dead.id] })).text;
    assert.match(prompt, /A QA run found 1 bug in this project/);
    assert.match(prompt, /gone\.html/);

    assert.equal((await call("tripwire_get_bug", { id: "F-999" })).error, true);
    assert.equal((await call("tripwire_list_bugs", { runId: "../../etc" })).error, true);
    const journeys = JSON.parse((await call("tripwire_replay_journeys")).text);
    assert.deepEqual(journeys.journeys, []);
  } finally {
    await client.close();
  }
});

const CLI = fileURLToPath(new URL("../../cli/src/index.ts", import.meta.url));

test("connect: the connection test passes for a real project and explains itself when it cannot start", { timeout: 120_000 }, async () => {
  const root = project(strictUrl);
  const ok = await verifyConnector(root, CLI);
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.project, "Connector test");
  assert.equal(ok.targets!.length, 1);
  assert.equal(ok.tools!.length, CONNECTOR_TOOLS.length);
  // A folder with no tripwire.config.ts: the connector cannot start, and the reason says why.
  const bad = await verifyConnector(mkdtempSync(join(tmpdir(), "tw-noconfig-")), CLI, 20_000);
  assert.equal(bad.ok, false);
  assert.ok(bad.reason && bad.reason.length > 5);
});

test("connect: adding Tripwire keeps the other servers, refuses a broken file, and can be undone", () => {
  const root = project(strictUrl);
  const site = mkdtempSync(join(tmpdir(), "tw-site-"));
  const made = installConnector({ client: "claude", projectDir: site, root, cliEntry: CLI });
  assert.equal(made.change, "created");
  assert.equal(made.file, join(site, ".mcp.json"));
  assert.equal(installConnector({ client: "claude", projectDir: site, root, cliEntry: CLI }).change, "already set");

  // Cursor keeps its settings in .cursor/mcp.json; a server that is already there stays.
  mkdirSync(join(site, ".cursor"));
  writeFileSync(join(site, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } }, note: "mine" }));
  const added = installConnector({ client: "cursor", projectDir: site, root, cliEntry: CLI });
  assert.equal(added.change, "added");
  const doc = JSON.parse(readFileSync(join(site, ".cursor", "mcp.json"), "utf8"));
  assert.deepEqual(Object.keys(doc.mcpServers).sort(), ["other", "tripwire"]);
  assert.equal(doc.note, "mine");
  assert.deepEqual(doc.mcpServers.tripwire.args.slice(1), ["mcp", "serve"]);

  // A different Tripwire location updates the entry in place.
  assert.equal(installConnector({ client: "cursor", projectDir: site, root: project(softUrl), cliEntry: CLI }).change, "updated");

  // A settings file that is not valid JSON is left exactly as it was.
  const broken = mkdtempSync(join(tmpdir(), "tw-broken-"));
  writeFileSync(join(broken, ".mcp.json"), "{ not json");
  assert.throws(() => installConnector({ client: "claude", projectDir: broken, root, cliEntry: CLI }), /not valid JSON, so it was left alone/);
  assert.equal(readFileSync(join(broken, ".mcp.json"), "utf8"), "{ not json");

  assert.deepEqual(removeConnector({ client: "cursor", projectDir: site }).removed, true);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(site, ".cursor", "mcp.json"), "utf8")).mcpServers), ["other"]);
  assert.equal(removeConnector({ client: "cursor", projectDir: site }).removed, false);
});
