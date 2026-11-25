// Tripwire as a plugin: the launcher an AI tool starts, in a project that has no Tripwire config
// yet. A real MCP client goes through it: status says "not set up", setup writes the config for a
// local address only, and the tools work straight after, with no restart.
// Also: what the launcher says while a first-time install is still running or has failed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CONNECTOR_TOOLS, targetOrigin, writeStarter } from "../src/index.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const PLUGIN = join(REPO, "plugin");
const env = (extra: Record<string, string>) => {
  const e = { ...process.env, ...extra } as Record<string, string>;
  delete e.TRIPWIRE_HOME;
  return e;
};
const body = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content[0]).text);

test("plugin files: the manifest, the marketplace entry and the skills agree", () => {
  const plugin = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"));
  const market = JSON.parse(readFileSync(join(REPO, ".claude-plugin", "marketplace.json"), "utf8"));
  const entry = market.plugins.find((p: { name: string }) => p.name === plugin.name);
  assert.ok(entry, "the marketplace lists the plugin");
  assert.equal(entry.source, "./plugin");
  assert.equal(entry.version, plugin.version);
  assert.deepEqual(plugin.mcpServers.tripwire.args, ["${CLAUDE_PLUGIN_ROOT}/launch.mjs"]);
  for (const skill of ["check", "fix", "security"]) {
    const text = readFileSync(join(PLUGIN, "skills", skill, "SKILL.md"), "utf8");
    assert.match(text, new RegExp(`^---\\nname: ${skill}\\ndescription: .+\\n---`));
    assert.ok(!text.includes("—"), `${skill}: no em dashes`);
    for (const tool of text.match(/tripwire_[a-z_]+/g) ?? []) assert.ok((CONNECTOR_TOOLS as readonly string[]).includes(tool), `${skill} names a real tool: ${tool}`);
  }
});

test("starter config: local addresses are told apart from the internet, and nothing is overwritten", () => {
  assert.deepEqual(targetOrigin("http://localhost:3000/shop?x=1"), { origin: "http://localhost:3000", local: true });
  assert.equal(targetOrigin("http://127.0.0.1:5188").local, true);
  assert.equal(targetOrigin("http://app.localhost:3000").local, true);
  assert.equal(targetOrigin("https://example.com").local, false);
  assert.equal(targetOrigin("http://localhost.example.com").local, false);
  assert.throws(() => targetOrigin("ftp://localhost"), /http or https/);
  const dir = mkdtempSync(join(tmpdir(), "tw-starter-"));
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n.env\n");
  const first = writeStarter(dir, { target: "http://localhost:3000", name: "My shop" });
  assert.equal(first.configWritten, true);
  assert.ok(!first.gitignoreAdded.includes(".env") && first.gitignoreAdded.includes("tripwire-runs/"));
  const kept = readFileSync(first.file, "utf8");
  const second = writeStarter(dir, { target: "http://localhost:9999" });
  assert.equal(second.configWritten, false);
  assert.equal(readFileSync(first.file, "utf8"), kept);
  assert.deepEqual(second.gitignoreAdded, []);
});

test("plugin: in a project with no config it says so, sets up a local address only, and then works", { timeout: 120_000 }, async () => {
  const project = mkdtempSync(join(tmpdir(), "tw-plugin-project-"));
  const client = new Client({ name: "plugin-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(PLUGIN, "launch.mjs")], env: env({ CLAUDE_PROJECT_DIR: project }), stderr: "pipe" }));
  try {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [...CONNECTOR_TOOLS].sort());
    const before = body(await client.callTool({ name: "tripwire_status", arguments: {} }));
    assert.equal(before.connected, true);
    assert.equal(before.setUp, false);
    assert.match(before.message, /not set up yet/);

    const early = await client.callTool({ name: "tripwire_list_runs", arguments: {} });
    assert.equal(early.isError, true);
    assert.match((early.content as { text: string }[])[0].text, /tripwire_setup/);

    const web = await client.callTool({ name: "tripwire_setup", arguments: { url: "https://example.com" } });
    assert.equal(web.isError, true, "an address on the internet is the owner's call");
    assert.ok(!existsSync(join(project, "tripwire.config.ts")));

    const done = body(await client.callTool({ name: "tripwire_setup", arguments: { url: "http://localhost:3000/shop", name: "My shop" } }));
    assert.equal(done.setUp, true);
    assert.equal(done.project, "My shop");
    assert.deepEqual(done.targets, [{ url: "http://localhost:3000", env: "staging" }]);
    assert.match(readFileSync(join(project, ".gitignore"), "utf8"), /tripwire-runs\//);

    const after = body(await client.callTool({ name: "tripwire_status", arguments: {} }));
    assert.equal(after.project, "My shop");
    assert.ok(!(await client.callTool({ name: "tripwire_list_runs", arguments: {} })).isError, "the other tools work with no restart");

    const again = await client.callTool({ name: "tripwire_setup", arguments: { url: "http://localhost:4000" } });
    assert.equal(again.isError, true, "setup never changes a config that is already there");
    assert.ok(!readFileSync(join(project, "tripwire.config.ts"), "utf8").includes("4000"));
  } finally { await client.close(); }
});

test("plugin: when Tripwire is not installed yet it still answers, and says plainly why setup failed", { timeout: 60_000 }, async () => {
  // A copy of the plugin folder on its own, the way an installed plugin is: no repository around it.
  const alone = mkdtempSync(join(tmpdir(), "tw-plugin-alone-"));
  cpSync(PLUGIN, join(alone, "plugin"), { recursive: true });
  const data = mkdtempSync(join(tmpdir(), "tw-plugin-data-"));
  const client = new Client({ name: "plugin-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(alone, "plugin", "launch.mjs")], env: env({ CLAUDE_PLUGIN_DATA: data, TRIPWIRE_REPO: join(alone, "no-such-repo") }), stderr: "pipe" }));
  try {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ["tripwire_status"]);
    let s = body(await client.callTool({ name: "tripwire_status", arguments: {} }));
    assert.equal(s.connected, true);
    assert.equal(s.ready, false);
    for (let i = 0; i < 100 && !/could not finish/.test(s.message); i++) {
      await new Promise((r) => setTimeout(r, 300));
      s = body(await client.callTool({ name: "tripwire_status", arguments: {} }));
    }
    assert.match(s.message, /could not finish its first-time setup/);
    assert.match(s.message, /switch the Tripwire plugin off and on/);
    assert.ok(existsSync(join(data, "install.log")));
    assert.ok(!existsSync(join(data, "install.lock")), "the lock is released after a failure");
  } finally { await client.close(); }
});
