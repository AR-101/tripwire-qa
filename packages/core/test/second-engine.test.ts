// The second engine (Selenium WebDriver) against a small local site: it agrees when the
// journey works, disagrees when an expectation is wrong, and is held to the allowlist.
// Skipped when Chrome or its driver cannot start on this machine.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { startRun, agentContext, executeTool, secondEngineTools, secondEngineStatus, type TripwireConfig } from "../src/index.ts";

let server: Server;
let outside: Server;
let base = "";
let outsideBase = "";
let outsideHits = 0;
let available = false;

const PAGES: Record<string, string> = {
  "/": `<!doctype html><title>Shop</title><h1>Welcome</h1><a href="/login">Sign in</a>`,
  "/login": `<!doctype html><title>Sign in</title><form onsubmit="event.preventDefault(); location.href = '/account?u=' + encodeURIComponent(document.getElementById('e').value)">
    <label for="e">Email</label><input id="e" type="email"><label>Plan <select id="p"><option>Free</option><option>Pro</option></select></label>
    <button type="submit">Sign in</button></form>`,
  "/account": `<!doctype html><title>Account</title><h1>Your account</h1><p id="who"></p><script>document.getElementById("who").textContent = "Signed in as " + new URL(location).searchParams.get("u")</script>`,
};

before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/leave") return res.end(`<!doctype html><title>leave</title><a href="${outsideBase}/x">Elsewhere</a>`);
    res.setHeader("content-type", "text/html");
    res.end(PAGES[path] ?? "<!doctype html><title>404</title>not found");
  });
  outside = createServer((_req, res) => { outsideHits++; res.end("outside"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => outside.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  outsideBase = `http://localhost:${(outside.address() as { port: number }).port}`;
  available = (await secondEngineStatus()).ok;
});
after(() => { server.close(); outside.close(); });

function ctxFor(env: "staging" | "production" = "staging") {
  const cfg: TripwireConfig = { name: "second-engine-test", targets: [{ url: base, env }], rateLimitPerSecond: 50 };
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-second-")), cfg, { kind: "test" });
  return { run, ctx: agentContext(run, "t") };
}
const journey = (expect: string) => [
  { do: "click", target: { role: "link", name: "Sign in" } },
  { do: "fill", target: { label: "Email" }, value: "a@example.test" },
  { do: "select", target: { css: "#p" }, value: "Pro" },
  { do: "click", target: { role: "button", name: "Sign in" } },
  { do: "expectUrl", url: "/account" },
  { do: "expectText", text: expect },
];
type Parsed = { passed: boolean; engine: string; steps: { ok: boolean; detail: string }[]; screenshot?: string; verdict: string };
type Out = { ok: boolean; output?: Parsed; error?: string };
// executeTool hands back text (what the model reads): JSON on success, "ERROR: ..." otherwise.
async function call(ctx: ReturnType<typeof ctxFor>["ctx"], input: unknown): Promise<Out> {
  const r = await executeTool(secondEngineTools, "verify.secondEngine", input, ctx);
  return r.ok ? { ok: true, output: JSON.parse(r.output) as Parsed } : { ok: false, error: r.output };
}

test("second engine: a working journey passes in Selenium and leaves a screenshot", async (t) => {
  if (!available) return t.skip("Chrome is not available to Selenium on this machine");
  const { run, ctx } = ctxFor();
  const r = await call(ctx, { url: base, steps: journey("Signed in as a@example.test") });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.output!.passed, true, JSON.stringify(r.output!.steps));
  assert.match(r.output!.engine, /^Selenium WebDriver \d/);
  assert.equal(r.output!.steps.length, 6);
  assert.ok(existsSync(join(run.dir, r.output!.screenshot!)));
  assert.match(r.output!.verdict, /Both engines agree/);
});

test("second engine: a wrong expectation is a disagreement, not a pass", async (t) => {
  if (!available) return t.skip("Chrome is not available to Selenium on this machine");
  const { ctx } = ctxFor();
  const r = await call(ctx, { url: base, steps: journey("Signed in as someone-else") });
  assert.equal(r.output!.passed, false);
  assert.equal(r.output!.steps.at(-1)!.ok, false);
  assert.match(r.output!.verdict, /disagrees at step 6/);
});

test("second engine: addresses outside the allowlist are refused and never reached", async (t) => {
  if (!available) return t.skip("Chrome is not available to Selenium on this machine");
  const { ctx } = ctxFor();
  const direct = await call(ctx, { url: `${outsideBase}/x`, steps: [{ do: "expectText", text: "outside" }] });
  assert.equal(direct.ok, false);
  const viaStep = await call(ctx, { url: base, steps: [{ do: "goto", url: `${outsideBase}/x` }, { do: "expectText", text: "outside" }] });
  assert.equal(viaStep.output!.passed, false);
  const viaLink = await call(ctx, { url: `${base}/leave`, steps: [{ do: "click", target: { role: "link", name: "Elsewhere" } }, { do: "expectText", text: "outside" }] });
  assert.equal(viaLink.output!.passed, false);
  assert.equal(outsideHits, 0, "the outside server was reached");
});

test("second engine: production targets are refused", async () => {
  const { ctx } = ctxFor("production");
  const r = await call(ctx, { url: base, steps: [{ do: "expectText", text: "Welcome" }] });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /production/);
});
