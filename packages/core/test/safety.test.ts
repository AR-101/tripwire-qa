// Phase 4 check, part 2: non-allowlisted domains are blocked, in code, at every layer.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { Guard, KillSwitch, RateLimiter, Vault, startRun, agentContext, executeTool, allTools, apiRequest, type TripwireConfig } from "../src/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PORT = 4199;
const DEMO = `http://127.0.0.1:${PORT}`;
let demo: ChildProcess;
let outsider: Server;
let outsiderHits = 0;
let OUTSIDE = "";

const cfg = (env: "staging" | "production" = "staging"): TripwireConfig => ({
  name: "test", targets: [{ url: DEMO, env }], rateLimitPerSecond: 50,
  testAccounts: [{ role: "userA", email: "usera@courtside.test", password: "Courtside#A1" }],
});

before(async () => {
  demo = spawn(process.execPath, [join(ROOT, "demo-target", "server.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  // A second local server that is NOT in the allowlist: it counts any request that reaches it.
  outsider = createServer((_, res) => { outsiderHits++; res.end("outside"); });
  await new Promise<void>((r) => outsider.listen(0, "127.0.0.1", r));
  OUTSIDE = `http://127.0.0.1:${(outsider.address() as { port: number }).port}`;
  for (let i = 0; i < 50; i++) { try { await fetch(DEMO); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
});
after(async () => { demo.kill(); await new Promise<void>((r) => outsider.close(() => r())); });

function tempRun(c = cfg()) {
  const root = mkdtempSync(join(tmpdir(), "tripwire-test-"));
  return startRun(root, c, { kind: "test" });
}

test("guard: only exact allowlisted origins pass", () => {
  const g = new Guard(cfg());
  assert.equal(g.url(`${DEMO}/login`), "staging");
  for (const bad of ["https://evil.example/", `http://127.0.0.1:${PORT + 1}/`, `https://127.0.0.1:${PORT}/`, "file:///etc/passwd", "javascript:alert(1)", "not a url"]) {
    assert.throws(() => g.url(bad), /BLOCKED/, bad);
  }
});

test("production: no payments, deletions or writes", () => {
  const g = new Guard(cfg("production"));
  assert.throws(() => g.apiMethod(`${DEMO}/api/bookings`, "POST"), /BLOCKED/);
  assert.equal(g.apiMethod(`${DEMO}/api/bookings`, "GET"), "production");
  assert.equal(g.request(`${DEMO}/api/pay`, "POST").ok, false);
  assert.equal(g.request(`${DEMO}/api/x`, "DELETE").ok, false);
  assert.equal(g.request(`${DEMO}/login`, "POST").ok, true, "logging in with a test account is allowed");
  assert.throws(() => g.click("production", "Pay LKR 5,000"), /BLOCKED/);
  assert.throws(() => g.click("production", "Delete account"), /BLOCKED/);
  assert.doesNotThrow(() => g.click("production", "Email"));
  assert.doesNotThrow(() => g.click("staging", "Pay LKR 5,000"));
  assert.equal(g.ratePerSecond("production"), 2, "production is capped so nothing looks like a load test");
});

test("vault: agents never see passwords, unknown accounts are refused", () => {
  const v = Vault.fromConfig(cfg());
  assert.deepEqual(v.describe(), [{ role: "userA", email: "usera@courtside.test", password: "{{account.userA.password}}" }]);
  assert.deepEqual(v.fill({ value: "{{account.userA.password}}" }), { value: "Courtside#A1" });
  assert.throws(() => v.fill("{{account.admin.password}}"), /BLOCKED/);
  assert.equal(v.redact("pw is Courtside#A1"), "pw is [secret]");
});

test("rate limiter paces requests per origin", async () => {
  const r = new RateLimiter();
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) await r.take(DEMO, 20);
  assert.ok(Date.now() - t0 >= 190, `5 requests at 20/s took ${Date.now() - t0}ms`);
});

test("api.request and crawl refuse outside hosts and never contact them", async () => {
  const run = tempRun();
  const ctx = agentContext(run, "api-1");
  outsiderHits = 0;
  const r = await executeTool(allTools, "api.request", { method: "GET", url: `${OUTSIDE}/steal` }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /BLOCKED/);
  const c = await executeTool(allTools, "crawl.sitemap", { url: OUTSIDE }, ctx);
  assert.match(c.output, /BLOCKED/);
  await assert.rejects(apiRequest({ guard: run.guard, rate: run.rate }, { method: "GET", url: OUTSIDE }), /BLOCKED/);
  assert.equal(outsiderHits, 0);
  const ok = await executeTool(allTools, "api.request", { method: "GET", url: `${DEMO}/api/courts` }, ctx);
  assert.equal(ok.ok, true, ok.output);
});

test("browser: blocked navigation, blocked in-page requests, password filled from the vault and redacted", async () => {
  const run = tempRun();
  const ctx = agentContext(run, "functional-1");
  outsiderHits = 0;
  try {
    const bad = await executeTool(allTools, "browser.open", { url: OUTSIDE }, ctx);
    assert.match(bad.output, /BLOCKED/);
    const open = await executeTool(allTools, "browser.open", { url: `${DEMO}/login` }, ctx);
    assert.equal(open.ok, true, open.output);
    const nav = await executeTool(allTools, "browser.goto", { url: `${OUTSIDE}/` }, ctx);
    assert.match(nav.output, /BLOCKED/);
    // The page itself tries to reach an outside host (script, image, fetch): all blocked by the route.
    await ctx.browser.page!.evaluate(async (u) => {
      await fetch(`${u}/fetch`).catch(() => {});
      const img = new Image(); img.src = `${u}/pixel.png`;
      await new Promise((r) => setTimeout(r, 300));
    }, OUTSIDE);
    const net = await executeTool(allTools, "browser.network", {}, ctx);
    assert.match(net.output, /not in the allowlist/);
    assert.equal(outsiderHits, 0, "no request reached the outside server");

    const fill = await executeTool(allTools, "browser.fill", { target: { label: "Password" }, value: "{{account.userA.password}}" }, ctx);
    assert.equal(fill.ok, true, fill.output);
    assert.equal(await ctx.browser.page!.getByLabel("Password").inputValue(), "Courtside#A1");
    const steps = readFileSync(join(run.dir, "steps.jsonl"), "utf8");
    assert.ok(!steps.includes("Courtside#A1"), "password never written to the step log");
    assert.ok(steps.includes("{{account.userA.password}}"));
  } finally {
    await ctx.browser.close();
  }
});

test("kill switch closes every browser and stops further tool calls", async () => {
  const run = tempRun();
  const a = agentContext(run, "a"), b = agentContext(run, "b");
  await a.browser.open(`${DEMO}/`);
  await b.browser.open(`${DEMO}/courts`);
  assert.ok(a.browser.isOpen() && b.browser.isOpen());
  await run.kill.kill("test");
  assert.ok(!a.browser.isOpen() && !b.browser.isOpen(), "all browsers closed");
  await assert.rejects(executeTool(allTools, "browser.snapshot", {}, a), /Run stopped/);
  assert.ok(existsSync(join(run.dir, "evidence", "videos", "a")), "video kept as evidence");
});

test("KillSwitch runs registered closers once", async () => {
  const k = new KillSwitch();
  let n = 0;
  k.register(() => { n++; });
  await k.kill(); await k.kill();
  assert.equal(n, 1);
  assert.throws(() => k.check(), /Run stopped/);
});

test("vault: roles with spaces fill and redact", () => {
  const v = new Vault([{ role: "Test User A", email: "a@courtside.test", password: "Courtside#A1" }]);
  assert.equal(v.fill("{{account.Test User A.password}}"), "Courtside#A1");
  assert.equal(v.fill({ x: "{{ account.Test User A.email }}" }).x, "a@courtside.test");
  assert.throws(() => v.fill("{{account.Test User C.password}}"), /no test account/);
  assert.equal(v.redact("pw Courtside#A1"), "pw [secret]");
});
