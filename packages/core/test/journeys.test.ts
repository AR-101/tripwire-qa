// Saved journeys: a journey both engines agree on is kept, replayed later by code alone, and
// repaired only in how it finds elements, never in what it expects.
// The saving half needs Selenium (skipped without Chrome); the replay half needs only Playwright.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { startRun, agentContext, executeTool, secondEngineTools, secondEngineStatus, listJourneys, replayJourney, repairJourney, renderPlaywrightSpec, saveJourney, describeStep, saveJourneyResult, readJourneyResult, Vault, type TripwireConfig, type Journey } from "../src/index.ts";

const SECRET = "hunter2-secret";
let server: Server;
let base = "";
let available = false;
// What the "app" looks like today. Tests change these to stand in for a redesign or a regression.
let buttonText = "Sign in";
let greeting = "Signed in as";

before(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("content-type", "text/html");
    if (u.pathname === "/login") return res.end(`<!doctype html><title>Sign in</title><form onsubmit="event.preventDefault(); location.href = '/account?u=' + encodeURIComponent(document.getElementById('e').value) + '&ok=' + (document.getElementById('p').value === '${SECRET}')">
      <label for="e">Email</label><input id="e" name="email" type="email"><label for="p">Password</label><input id="p" name="password" type="password">
      <button id="go" type="submit">${buttonText}</button></form>`);
    if (u.pathname === "/account") return res.end(`<!doctype html><title>Account</title><h1>Your account</h1><p>${u.searchParams.get("ok") === "true" ? `${greeting} ${u.searchParams.get("u")}` : "Wrong password"}</p>`);
    res.end(`<!doctype html><title>Shop</title><h1>Welcome</h1><a href="/login">Sign in</a>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  available = (await secondEngineStatus()).ok;
});
after(() => server.close());

const cfgFor = (env: "staging" | "production" = "staging"): TripwireConfig => ({ name: "journeys-test", targets: [{ url: base, env }], rateLimitPerSecond: 50, testAccounts: [{ role: "user", email: "a@example.test", password: SECRET }] });
function runFor(env: "staging" | "production" = "staging") {
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-journey-")), cfgFor(env), { kind: "test" });
  return { run, ctx: agentContext(run, "t") };
}
const STEPS = [
  { do: "fill", target: { label: "Email" }, value: "a@example.test" },
  { do: "fill", target: { label: "Password" }, value: "{{account.user.password}}" },
  { do: "click", target: { role: "button", name: "Sign in" } },
  { do: "expectUrl", url: "/account" },
  { do: "expectText", text: "Signed in as a@example.test" },
];
// What the tool would have saved, for the tests that do not need Selenium.
const SAVED: Journey = {
  name: "Sign in and reach the account page", kind: "flow", start: "/login", viewport: "1440x900",
  steps: [
    { do: "fill", target: { label: "Email" }, value: "a@example.test", alts: [{ css: "#e" }] },
    { do: "fill", target: { label: "Password" }, value: "{{account.user.password}}", alts: [{ css: "#p" }] },
    { do: "click", target: { role: "button", name: "Sign in" }, alts: [{ css: "#go" }] },
    { do: "expectUrl", url: "/account" },
    { do: "expectText", text: "Signed in as a@example.test" },
  ],
};
const replay = (j: Journey, env: "staging" | "production" = "staging") => { const { run } = runFor(env); return replayJourney({ journey: j, baseUri: base, guard: run.guard, rate: run.rate, kill: run.kill, vault: run.vault, runDir: run.dir }); };

test("journeys: a journey both engines agree on is saved, with no password on disk", async (t) => {
  if (!available) return t.skip("Chrome is not available to Selenium on this machine");
  buttonText = "Sign in"; greeting = "Signed in as";
  const { run, ctx } = runFor();
  const r = await executeTool(secondEngineTools, "verify.secondEngine", { url: `${base}/login`, steps: STEPS, name: "Sign in and reach the account page" }, ctx);
  assert.equal(r.ok, true, r.output);
  const out = JSON.parse(r.output);
  assert.equal(out.passed, true, JSON.stringify(out.steps));
  assert.deepEqual(out.saved, { journey: "exports/journeys/sign-in-and-reach-the-account-page.json", test: "exports/playwright/sign-in-and-reach-the-account-page.spec.mjs" });
  assert.equal(out.steps[0].alts, undefined, "the other ways are kept in the file, not sent back to the model");

  const json = readFileSync(join(run.dir, out.saved.journey), "utf8");
  const spec = readFileSync(join(run.dir, out.saved.test), "utf8");
  for (const text of [json, spec, r.output]) assert.ok(!text.includes(SECRET), "the password is not written anywhere");
  const [saved] = listJourneys(run.dir);
  assert.equal(saved.journey.start, "/login");
  assert.equal(saved.journey.steps[1].value, "{{account.user.password}}");
  assert.ok(saved.journey.steps[2].alts?.some((a) => a.css === "#go"), JSON.stringify(saved.journey.steps[2].alts));
  assert.match(spec, /await page\.getByLabel\("Password"\)\.fill\(process\.env\.TRIPWIRE_ACCOUNT_USER_PASSWORD\);/);
  assert.match(spec, /test\.skip\(!process\.env\.TRIPWIRE_ACCOUNT_USER_PASSWORD/);
  assert.match(spec, /await expect\(page\)\.toHaveURL\(\/\\\/account\/\);/);
  assert.ok(existsSync(join(run.dir, "exports", "playwright", "playwright.config.mjs")));

  // A journey the second engine disagrees on is not saved.
  const bad = JSON.parse((await executeTool(secondEngineTools, "verify.secondEngine", { url: `${base}/login`, steps: [...STEPS.slice(0, 4), { do: "expectText", text: "Signed in as nobody" }], name: "Wrong" }, ctx)).output);
  assert.equal(bad.saved, undefined);
  assert.equal(listJourneys(run.dir).length, 1);
});

test("journeys: a saved flow replays by code, with the password filled from the vault", { timeout: 120_000 }, async () => {
  buttonText = "Sign in"; greeting = "Signed in as";
  const r = await replay(SAVED);
  assert.equal(r.passed, true, JSON.stringify(r.steps));
  assert.equal(r.outcome, "still works");
  assert.equal(r.good, true);
  assert.deepEqual(r.repairs, []);
  assert.ok(!JSON.stringify(r).includes(SECRET));
});

test("journeys: a renamed button is found another way, and the repair touches only how it is found", { timeout: 120_000 }, async () => {
  buttonText = "Log in"; greeting = "Signed in as";
  const r = await replay(SAVED);
  assert.equal(r.passed, true, JSON.stringify(r.steps));
  assert.deepEqual(r.repairs, [{ step: 3, from: { role: "button", name: "Sign in" }, to: { css: "#go" } }]);
  assert.match(r.steps[2].detail, /found another way/);

  const fixed = repairJourney(SAVED, r.repairs);
  assert.deepEqual(fixed.steps[2].target, { css: "#go" });
  assert.deepEqual(fixed.steps[2].alts, [{ role: "button", name: "Sign in" }]);
  // Everything that is not a locator is exactly as it was.
  const bare = (j: Journey) => j.steps.map(({ target: _t, alts: _a, ...rest }) => rest);
  assert.deepEqual(bare(fixed), bare(SAVED));
  assert.deepEqual(fixed.steps.slice(3), SAVED.steps.slice(3));
  assert.match(renderPlaywrightSpec(fixed), /await page\.locator\("#go"\)\.click\(\);/);
  buttonText = "Sign in";
});

test("journeys: a broken expectation is never repaired away", { timeout: 120_000 }, async () => {
  buttonText = "Sign in"; greeting = "Hello";
  const r = await replay(SAVED);
  assert.equal(r.passed, false);
  assert.equal(r.outcome, "broke");
  assert.equal(r.good, false);
  assert.equal(r.steps.at(-1)!.do, "expectText");
  assert.deepEqual(r.repairs, []);
  // A repair aimed at an expectation, or at a locator that was never recorded, changes nothing.
  assert.deepEqual(repairJourney(SAVED, [{ step: 5, from: {}, to: { text: "Hello" } }]), SAVED);
  assert.deepEqual(repairJourney(SAVED, [{ step: 3, from: { role: "button", name: "Sign in" }, to: { css: "body" } }]), SAVED);
  greeting = "Signed in as";
});

test("journeys: a bug journey says whether the bug is still there", { timeout: 120_000 }, async () => {
  buttonText = "Sign in"; greeting = "Signed in as";
  const bug: Journey = { name: "A wrong password still opens the account address", kind: "bug", start: "/login", viewport: "1440x900", steps: [
    { do: "fill", target: { label: "Email" }, value: "a@example.test" },
    { do: "fill", target: { label: "Password" }, value: "nope" },
    { do: "click", target: { css: "#go" } },
    { do: "expectUrl", url: "/account" },
  ] };
  const there = await replay(bug);
  assert.deepEqual([there.passed, there.outcome, there.good], [true, "bug still there", false]);
  const gone = await replay({ ...bug, steps: [...bug.steps, { do: "expectText", text: "Signed in as" }] });
  assert.deepEqual([gone.passed, gone.outcome, gone.good], [false, "bug no longer shows", true]);
  assert.match(renderPlaywrightSpec(bug), /test\("Reproduces: A wrong password still opens the account address"/);
});

test("journeys: nothing replays on production, and saving puts placeholders back", async () => {
  await assert.rejects(() => replay(SAVED, "production"), /never replay on a production target/);
  const dir = mkdtempSync(join(tmpdir(), "tw-journey-save-"));
  const vault = Vault.fromConfig(cfgFor());
  const typed: Journey = { ...SAVED, steps: SAVED.steps.map((s) => (s.value?.includes("account.user") ? { ...s, value: SECRET } : s)) };
  const out = saveJourney(dir, base, typed, vault);
  const json = readFileSync(join(dir, out.journey), "utf8");
  assert.ok(!json.includes(SECRET));
  assert.match(json, /\{\{account\.user\.password\}\}/);
});

test("journeys: steps read in plain words, and the last result is kept beside the journey", () => {
  assert.deepEqual(SAVED.steps.map(describeStep), [
    'Type "a@example.test" into field "Email"',
    'Type the user password into field "Password"',
    'Click button "Sign in"',
    'Expect the address to contain "/account"',
    'Expect to see "Signed in as a@example.test"',
  ]);
  const dir = mkdtempSync(join(tmpdir(), "tw-journey-last-"));
  const out = saveJourney(dir, base, SAVED, Vault.fromConfig(cfgFor()));
  assert.equal(readJourneyResult(out.file), undefined);
  saveJourneyResult(out.file, { name: SAVED.name, kind: "flow", passed: false, outcome: "broke", good: false, ms: 1200, repairs: [], steps: [{ n: 1, do: "fill", ok: true, detail: "typed" }, { n: 2, do: "click", ok: false, detail: "could not find button" }] });
  const last = readJourneyResult(out.file)!;
  assert.deepEqual([last.outcome, last.good, last.failedStep], ["broke", false, { n: 2, detail: "could not find button" }]);
  assert.equal(listJourneys(dir).length, 1, "the result file is not mistaken for a journey");
});
