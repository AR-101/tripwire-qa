// The update check and the Vitest handover: plain code, no network, no install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { checkUpdates, compareVersions, pinnedEngines, pickEngines, renderVitest, writeVitest, VITEST_VERSION, type PinnedEngine, type ApiCheck } from "../src/index.ts";

const NOW = new Date("2026-11-24T12:00:00Z");
const engine = (over: Partial<PinnedEngine>): PinnedEngine => ({ name: "X", job: "", source: "npm", id: "x", pinned: "1.2.3", where: "here", notes: "", ...over });
const reply = (body: string, headers: Record<string, string> = {}, status = 200) => ({ ok: status < 400, status, text: async () => body, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null } });
const npm = (latest: string, at: string) => JSON.stringify({ "dist-tags": { latest }, time: { [latest]: at } });

test("updates: versions compare by number, not by text", () => {
  assert.equal(compareVersions("5.10.0", "5.9.3"), 1);
  assert.equal(compareVersions("4.52.0", "4.52"), 0);
  assert.equal(compareVersions("1.9.9", "2.0.0"), -1);
});

test("updates: current, wait for a young release, update when it has aged, and say when a major changes", async () => {
  const seenUrls: string[] = [];
  const fetch = async (url: string) => {
    seenUrls.push(url);
    if (url.endsWith("/current")) return reply(npm("1.2.3", "2026-01-01T00:00:00Z"));
    if (url.endsWith("/young")) return reply(npm("1.2.4", "2026-11-23T09:00:00Z"));
    if (url.endsWith("/aged")) return reply(npm("1.3.0", "2026-10-01T00:00:00Z"));
    if (url.endsWith("/major")) return reply(npm("2.0.0", "2026-10-01T00:00:00Z"));
    if (url.endsWith("/beta")) return reply(npm("2.0.0-beta.1", "2026-10-01T00:00:00Z"));
    return reply("no", {}, 503);
  };
  const rows = await checkUpdates({ fetch, now: NOW, engines: ["current", "young", "aged", "major", "beta", "down"].map((id) => engine({ name: id, id })) });
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(by.current.state, "current");
  assert.equal(by.young.state, "wait");
  assert.equal(by.young.ageDays, 1);
  assert.match(by.young.advice, /came out 1 day ago\. Wait until it is 14 days old/);
  assert.equal(by.aged.state, "update");
  assert.equal(by.aged.sameMajor, true);
  assert.equal(by.major.state, "update");
  assert.match(by.major.advice, /new major version/);
  assert.equal(by.beta.state, "unknown", "a pre-release is never offered as an update");
  assert.equal(by.down.state, "unknown");
  assert.match(by.down.advice, /Could not reach the registry: npm answered 503/);
  assert.ok(seenUrls.every((u) => u.startsWith("https://registry.npmjs.org/")), "only package names go out");
  // A shorter waiting period turns the young release into an update.
  assert.equal((await checkUpdates({ fetch, now: NOW, minAgeDays: 0, engines: [engine({ id: "young" })] }))[0].state, "update");
});

test("updates: Maven Central is read from its version list, skipping pre-releases", async () => {
  const fetch = async (url: string, init?: { method?: string }) => {
    if (url === "https://repo1.maven.org/maven2/io/rest-assured/rest-assured/maven-metadata.xml") return reply("<metadata><versioning><versions><version>5.5.7</version><version>5.10.0</version><version>6.0.0-RC1</version><version>5.9.0</version></versions></versioning></metadata>");
    if (url === "https://repo1.maven.org/maven2/io/rest-assured/rest-assured/5.10.0/rest-assured-5.10.0.pom" && init?.method === "HEAD") return reply("", { "last-modified": "Sat, 24 Oct 2026 12:00:00 GMT" });
    return reply("", {}, 404);
  };
  const [row] = await checkUpdates({ fetch, now: NOW, engines: [engine({ source: "maven", id: "io.rest-assured:rest-assured", pinned: "5.5.7" })] });
  assert.equal(row.latest, "5.10.0");
  assert.equal(row.ageDays, 31);
  assert.equal(row.state, "update");

  // A pin held on its major version is offered updates on that line only; the newer major is mentioned.
  const held = async (url: string, init?: { method?: string }) => {
    if (url.endsWith("maven-metadata.xml")) return reply("<versions><version>5.5.7</version><version>5.5.8</version><version>6.3.0</version></versions>");
    if (url.endsWith("rest-assured-5.5.8.pom") && init?.method === "HEAD") return reply("", { "last-modified": "Sat, 24 Oct 2026 12:00:00 GMT" });
    return reply("", {}, 404);
  };
  const [h] = await checkUpdates({ fetch: held, now: NOW, engines: [engine({ source: "maven", id: "io.rest-assured:rest-assured", pinned: "5.5.7", hold: "the 5 line runs on Java 8" })] });
  assert.equal(h.latest, "5.5.8");
  assert.equal(h.newerMajor, "6.3.0");
  assert.equal(h.state, "update");
  assert.match(h.advice, /6\.3\.0 also exists, but this pin is held: the 5 line runs on Java 8\./);
});

test("updates: every engine Tripwire pins is on the list with a real version", () => {
  const list = pinnedEngines();
  assert.deepEqual(list.map((e) => e.name), ["Playwright", "Selenium WebDriver", "REST Assured", "JUnit", "Maven Surefire", "Vitest", "0security", "CodeGraph"]);
  for (const e of list) assert.match(e.pinned, /^\d+\.\d+/, e.name);
});

const CHECKS: ApiCheck[] = [
  { name: "Health answers", method: "get", path: "/api/health", expectStatus: 200, expectBodyContains: ["\"ok\":true"] },
  { name: "Old address redirects", method: "GET", path: "/old", expectStatus: 302 },
  { name: "A bad \"court\" is refused", method: "POST", path: "/api/bookings", headers: { "Content-Type": "application/json" }, body: "{\"court\": \"x\"}\n", expectStatus: 400, expectBodyLacks: ["stack"] },
  { name: "Another user cannot read my booking", method: "GET", path: "/api/bookings/1001", headers: { Cookie: "${USER_B_COOKIE}" }, expectStatus: 403, failsToday: true },
  { name: "Health answers", method: "GET", path: "/api/health", expectStatus: 500 },
];

test("vitest: Node projects get Vitest tests, Java projects keep REST Assured", () => {
  assert.equal(pickEngines({ check: "api", stack: ["node"], selenium: true }).handover, "Vitest");
  assert.equal(pickEngines({ check: "api", stack: ["java", "node"], selenium: true }).handover, "REST Assured");
  assert.equal(pickEngines({ check: "api", stack: ["python"], selenium: true }).handover, undefined);
});

test("vitest: the handover is a small npm project, and no secret is written into it", () => {
  const run = mkdtempSync(join(tmpdir(), "tw-vt-"));
  const out = writeVitest(run, "Booking access!", "http://127.0.0.1:4100/", CHECKS);
  assert.equal(out.file, "exports/vitest/booking-access.test.mjs");
  const pkg = JSON.parse(readFileSync(join(run, out.project, "package.json"), "utf8"));
  assert.equal(pkg.devDependencies.vitest, VITEST_VERSION);
  assert.equal(pkg.scripts.test, "vitest run");
  const src = readFileSync(join(run, out.file), "utf8");
  assert.match(src, /import \{ expect, test \} from "vitest";/);
  assert.match(src, /redirect: "manual"/);
  assert.match(src, /test\.skipIf\(!process\.env\.USER_B_COOKIE\)\("Another user cannot read my booking"/);
  assert.match(src, /"Cookie": process\.env\.USER_B_COOKIE/);
  assert.match(src, /test\("Health answers \(2\)"/);
  assert.match(src, /expect\(r\.text\)\.not\.toContain\("stack"\);/);
});

test("vitest: the generated file is real JavaScript that makes the right requests (run with a stand-in for Vitest)", async () => {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.url === "/old") { res.writeHead(302, { location: "/api/health" }); return res.end(); }
    if (req.url === "/api/health") { res.writeHead(200); return res.end('{"ok":true}'); }
    res.writeHead(400); res.end('{"error":"bad"}');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const dir = mkdtempSync(join(tmpdir(), "tw-vt-run-"));
    // A tiny stand-in with the three things the generated file uses. Vitest itself is not installed here.
    mkdirSync(join(dir, "node_modules", "vitest"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "vitest", "package.json"), JSON.stringify({ name: "vitest", type: "module", main: "index.js" }));
    writeFileSync(join(dir, "node_modules", "vitest", "index.js"), `
      globalThis.__tw = [];
      const add = (name, fn, skipped) => globalThis.__tw.push({ name, fn, skipped });
      export const test = (name, fn) => add(name, fn, false);
      test.skipIf = (cond) => (name, fn) => add(name, fn, !!cond);
      const fail = (m) => { throw new Error(m); };
      export const expect = (v) => ({
        toBe: (x) => v === x || fail("expected " + x + " but got " + v),
        toContain: (x) => String(v).includes(x) || fail("missing " + x),
        not: { toContain: (x) => !String(v).includes(x) || fail("should not contain " + x) },
      });`);
    writeFileSync(join(dir, "checks.test.mjs"), renderVitest(base, CHECKS));
    assert.ok(existsSync(join(dir, "checks.test.mjs")));
    await import(pathToFileURL(join(dir, "checks.test.mjs")).href);
    const tests = (globalThis as unknown as { __tw: { name: string; fn: () => Promise<void>; skipped: boolean }[] }).__tw;
    const results: Record<string, string> = {};
    for (const t of tests) results[t.name] = t.skipped ? "skipped" : await t.fn().then(() => "passed", () => "failed");
    assert.deepEqual(results, {
      "Health answers": "passed",
      "Old address redirects": "passed",
      "A bad \"court\" is refused": "passed",
      "Another user cannot read my booking": "skipped",
      "Health answers (2)": "failed",
    });
    assert.ok(!hits.includes("GET /api/bookings/1001"), "a skipped check sends nothing");
    assert.deepEqual(hits.filter((h) => h === "GET /old").length, 1, "the redirect was not followed twice");
  } finally { server.close(); }
});
