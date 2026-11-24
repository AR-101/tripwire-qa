// Vitest for real: generated JavaScript tests are run with Tripwire's own pinned Vitest against
// a small local API, and the result is compared with what the agent said it saw.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { startRun, agentContext, executeTool, engineTools, writeVitest, runVitest, compareApiRun, vitestBin, VITEST_VERSION, type TripwireConfig, type ApiCheck } from "../src/index.ts";

let server: Server;
let base = "";
const seen: { url: string; cookie?: string }[] = [];

before(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url ?? "", cookie: req.headers.cookie });
    const json = (code: number, body: string) => { res.writeHead(code, { "content-type": "application/json" }); res.end(body); };
    if (req.url === "/api/bookings/1001") return req.headers.cookie === "user=b" ? json(200, '{"id":1001,"card":"card ending 4242"}') : json(401, '{"error":"sign in"}');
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
  { name: "Signed out cannot read a booking", method: "GET", path: "/api/bookings/1001", expectStatus: 401, expectBodyLacks: ["card ending"] },
  { name: "Another user cannot read my booking", method: "GET", path: "/api/bookings/1001", headers: { Cookie: "${TW_TEST_USER_B}" }, expectStatus: 403, failsToday: true },
];

test("vitest: the installed version is the one written into exported projects", () => {
  const bin = vitestBin();
  assert.ok(bin, "Vitest is installed with Tripwire");
  assert.equal(JSON.parse(readFileSync(join(bin!, "..", "package.json"), "utf8")).version, VITEST_VERSION);
});

test("vitest: generated tests run and report each check, and no shell variable reaches them unasked", { timeout: 180_000 }, async () => {
  const run = mkdtempSync(join(tmpdir(), "tw-vt-"));
  const out = writeVitest(run, "Booking access", base, CHECKS);
  const dir = join(run, out.project);

  process.env.TW_TEST_USER_B = "user=b";
  seen.length = 0;
  const closed = await runVitest({ projectDir: dir, baseUri: base });
  delete process.env.TW_TEST_USER_B;
  assert.equal(closed.ran, true, closed.reason);
  const by = (r: typeof closed, n: string) => r.results.find((x) => x.name === n);
  assert.equal(by(closed, "Health answers")?.status, "passed");
  assert.equal(by(closed, "Old address redirects")?.status, "passed");
  assert.equal(by(closed, "Signed out cannot read a booking")?.status, "passed");
  assert.equal(by(closed, "Another user cannot read my booking")?.status, "skipped");
  assert.ok(!seen.some((s) => s.cookie), "the cookie never left this process");
  let cmp = compareApiRun(CHECKS, closed, "Vitest");
  assert.deepEqual([cmp.agree, cmp.disagree, cmp.skipped], [3, 0, 1]);

  const open = await runVitest({ projectDir: dir, file: "booking-access.test.mjs", baseUri: base, env: { TW_TEST_USER_B: "user=b" } });
  const bug = by(open, "Another user cannot read my booking");
  assert.equal(bug?.status, "failed");
  assert.match(bug?.message ?? "", /expected 200 to be 403/);
  cmp = compareApiRun(CHECKS, open, "Vitest");
  assert.deepEqual([cmp.agree, cmp.disagree, cmp.skipped], [4, 0, 0]);
  assert.match(cmp.verdict, /Vitest saw the same as you on 4 checks/);
});

function ctxFor(env: "staging" | "production") {
  const cfg: TripwireConfig = { name: "vitest-test", targets: [{ url: base, env }], rateLimitPerSecond: 50 };
  return agentContext(startRun(mkdtempSync(join(tmpdir(), "tw-vt-run-")), cfg, { kind: "test" }), "t");
}

test("vitest: the export tool writes Vitest by default, runs it and reports a disagreement", { timeout: 180_000 }, async () => {
  const ctx = ctxFor("staging");
  const good = JSON.parse((await executeTool(engineTools, "verify.exportApiTests", { name: "Health", checks: [CHECKS[0], CHECKS[1]] }, ctx)).output);
  assert.equal(good.format, "Vitest");
  assert.equal(good.file, "exports/vitest/health.test.mjs");
  assert.deepEqual([good.secondRun.agree, good.secondRun.disagree], [2, 0]);

  const wrong = JSON.parse((await executeTool(engineTools, "verify.exportApiTests", { name: "Wrong", checks: [{ name: "Health is down", method: "GET", path: "/api/health", expectStatus: 503 }] }, ctx)).output);
  assert.equal(wrong.secondRun.disagree, 1);
  assert.match(wrong.verdict, /Vitest disagrees on 1 of 1: "Health is down" \(you said it passes today, Vitest failed\)/);
  assert.match(wrong.verdict, /needs_review/);
});

test("vitest: tests are written but never run against production", { timeout: 60_000 }, async () => {
  seen.length = 0;
  const o = JSON.parse((await executeTool(engineTools, "verify.exportApiTests", { name: "Health", checks: [CHECKS[0]] }, ctxFor("production"))).output);
  assert.match(o.note, /never run against production/);
  assert.equal(o.secondRun, undefined);
  assert.equal(seen.length, 0);
});
