// REST Assured for real: generated Java tests are compiled and run with Maven against a small
// local API, and the result is compared with what the agent said it saw.
// Skipped when this machine has no Java development kit or no Maven.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { startRun, agentContext, executeTool, engineTools, toolchain, canRunJava, writeRestAssured, runRestAssured, compareApiRun, type TripwireConfig, type ApiCheck } from "../src/index.ts";

const tools = toolchain();
const skip = canRunJava(tools) ? false : "needs a Java development kit and Maven";
let server: Server;
let base = "";
const seen: { url: string; cookie?: string; auth?: string }[] = [];

before(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url ?? "", cookie: req.headers.cookie, auth: req.headers.authorization });
    const json = (code: number, body: string) => { res.writeHead(code, { "content-type": "application/json" }); res.end(body); };
    if (req.url === "/api/bookings/1001") return req.headers.cookie === "user=b" ? json(200, '{"id":1001,"card":"card ending 4242"}') : json(401, '{"error":"sign in"}');
    if (req.url === "/api/bookings" && req.method === "POST") return json(400, '{"error":"bad court"}');
    if (req.url === "/old") { res.writeHead(302, { location: "/api/health" }); return res.end(); }
    if (req.url === "/api/health") return json(200, '{"ok":true}');
    json(404, '{"error":"not found"}');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

const CHECKS: ApiCheck[] = [
  { name: "Health answers", method: "GET", path: "/api/health", expectStatus: 200, expectBodyContains: ["\"ok\":true"] },
  { name: "Old address redirects", method: "GET", path: "/old", expectStatus: 302 },
  { name: "A bad \"court\" is refused", method: "POST", path: "/api/bookings", headers: { "Content-Type": "application/json" }, body: "{\"court\": \"x\"}\n", expectStatus: 400, expectBodyContains: ["error"] },
  { name: "Signed out cannot read a booking", method: "GET", path: "/api/bookings/1001", expectStatus: 401, expectBodyLacks: ["card ending"] },
  { name: "Another user cannot read my booking", method: "GET", path: "/api/bookings/1001", headers: { Cookie: "${TW_TEST_USER_B}" }, expectStatus: 403, expectBodyLacks: ["card ending"], failsToday: true },
];

test("rest assured: generated tests compile, run and report each check", { skip, timeout: 600_000 }, async () => {
  const run = mkdtempSync(join(tmpdir(), "tw-ra-"));
  const out = writeRestAssured(run, "Booking access", base, CHECKS);
  const dir = join(run, out.project);

  // Nothing from this process's environment reaches the tests unless it is passed by name.
  process.env.TW_TEST_USER_B = "user=b";
  seen.length = 0;
  const closed = await runRestAssured({ projectDir: dir, baseUri: base, tools });
  delete process.env.TW_TEST_USER_B;
  assert.equal(closed.ran, true, closed.reason);
  const by = (r: typeof closed, n: string) => r.results.find((x) => x.name === n);
  assert.equal(by(closed, "Health answers")?.status, "passed");
  assert.equal(by(closed, "Old address redirects")?.status, "passed", "a redirect is not followed, the same as Tripwire's client");
  assert.equal(by(closed, "A bad \"court\" is refused")?.status, "passed");
  assert.equal(by(closed, "Signed out cannot read a booking")?.status, "passed");
  assert.equal(by(closed, "Another user cannot read my booking")?.status, "skipped");
  assert.ok(!seen.some((s) => s.cookie), "the cookie never left this process");
  let cmp = compareApiRun(CHECKS, closed);
  assert.deepEqual([cmp.agree, cmp.disagree, cmp.skipped], [4, 0, 1]);
  assert.match(cmp.verdict, /saw the same as you on 4 checks/);

  // Passed by name: the bug check runs, fails as the agent said it would, and the engines agree.
  const open = await runRestAssured({ projectDir: dir, cls: "BookingAccessTest", baseUri: base, tools, env: { TW_TEST_USER_B: "user=b" } });
  const bug = by(open, "Another user cannot read my booking");
  assert.equal(bug?.status, "failed");
  assert.match(bug?.message ?? "", /403/);
  cmp = compareApiRun(CHECKS, open);
  assert.deepEqual([cmp.agree, cmp.disagree, cmp.skipped], [5, 0, 0]);

  // An agent that claims something REST Assured does not see gets a disagreement, by name.
  cmp = compareApiRun(CHECKS.map((c) => (c.name === "Health answers" ? { ...c, failsToday: true } : c)), open);
  assert.equal(cmp.disagree, 1);
  assert.match(cmp.verdict, /disagrees on 1 of 5: "Health answers" \(you said it fails today, REST Assured passed\)/);
  assert.match(cmp.verdict, /needs_review/);
});

function ctxFor(env: "staging" | "production") {
  const cfg: TripwireConfig = { name: "rest-assured-test", targets: [{ url: base, env }], rateLimitPerSecond: 50 };
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-ra-run-")), cfg, { kind: "test" });
  return agentContext(run, "t");
}

test("rest assured: the export tool runs the tests and says whether both engines agree", { skip, timeout: 600_000 }, async () => {
  const ctx = ctxFor("staging");
  const good = await executeTool(engineTools, "verify.exportApiTests", { format: "rest-assured", name: "Health", checks: [CHECKS[0], CHECKS[1]] }, ctx);
  assert.equal(good.ok, true, good.output);
  const a = JSON.parse(good.output);
  assert.equal(a.secondEngine.engine, "REST Assured");
  assert.deepEqual([a.secondEngine.agree, a.secondEngine.disagree], [2, 0]);

  const wrong = await executeTool(engineTools, "verify.exportApiTests", { format: "rest-assured", name: "Wrong", checks: [{ name: "Health is down", method: "GET", path: "/api/health", expectStatus: 503 }] }, ctx);
  const b = JSON.parse(wrong.output);
  assert.equal(b.secondEngine.disagree, 1);
  assert.match(b.verdict, /needs_review/);

  const off = await executeTool(engineTools, "verify.exportApiTests", { format: "rest-assured", name: "Elsewhere", checks: [{ name: "x", method: "GET", path: "//example.com/x", expectStatus: 200 }] }, ctx);
  assert.equal(off.ok, false);
});

test("rest assured: tests are written but never run against production", { timeout: 60_000 }, async () => {
  const ctx = ctxFor("production");
  seen.length = 0;
  const r = await executeTool(engineTools, "verify.exportApiTests", { format: "rest-assured", name: "Health", checks: [CHECKS[0]] }, ctx);
  const o = JSON.parse(r.output);
  assert.match(o.note, /never run against production/);
  assert.equal(o.secondEngine, undefined);
  assert.equal(seen.length, 0);
});
