// Dialogs, reachability and browser engines, against small local pages (no keys, no demo app).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import { startRun, agentContext, executeTool, allTools, browserEngines, BrowserSession, ENGINES, type TripwireConfig } from "../src/index.ts";

let server: Server;
let base = "";
const hits: Record<string, number> = {};

const PAGES: Record<string, string> = {
  "/dialogs": `<!doctype html><title>start</title>
    <button onclick="if (confirm('Archive this item?')) fetch('/api/archive', { method: 'POST' }).then(() => document.title = 'archived'); else document.title = 'kept';">Archive</button>
    <button onclick="document.title = 'name:' + prompt('New name?', 'x');">Rename</button>
    <button onclick="alert('Saved.'); document.title = 'alerted';">Save</button>`,
  // A bottom bar like a booking summary: fixed width info + a button, in a box with overflow hidden.
  "/bar": `<!doctype html><title>bar</title><style>
      body { margin: 0 } .bar { position: fixed; bottom: 0; left: 0; right: 0; display: flex; overflow: hidden; gap: 8px; padding: 8px }
      .info { flex: 0 0 360px } @media (min-width: 800px) { .info { flex: 1 } }</style>
    <main><a href="/bar">Home</a></main><div class="bar"><div class="info">Total LKR 2,500</div><button>Confirm</button></div>`,
  "/wide": `<!doctype html><title>wide</title><body style="margin:0"><div class="banner" style="width:600px">wide banner</div><button>Fine</button></body>`,
  "/covered": `<!doctype html><title>covered</title><body style="margin:0">
    <button style="position:absolute; top:10px; left:10px; width:120px; height:40px">Under</button>
    <div class="promo" style="position:absolute; top:0; left:0; width:300px; height:80px; background:#eee">promo</div></body>`,
};

before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    hits[path] = (hits[path] ?? 0) + 1;
    if (path.startsWith("/api/")) { res.setHeader("content-type", "application/json"); return res.end("{\"ok\":true}"); }
    if (path === "/sw.js") {
      // A service worker that tries to reach the server named in ?out= when it installs and activates.
      res.setHeader("content-type", "text/javascript");
      return res.end(`const out = new URL(location).searchParams.get("out");
        self.addEventListener("install", (e) => e.waitUntil(fetch("http://" + out + "/sw-fetch").catch(() => {})));
        self.addEventListener("activate", () => { try { new WebSocket("ws://" + out + "/sw-ws"); } catch {} });`);
    }
    res.setHeader("content-type", "text/html");
    res.end(PAGES[path] ?? "<!doctype html><title>404</title>not found");
  });
  // A tiny WebSocket endpoint on the allowed origin: handshake, then one "hello" text frame.
  server.on("upgrade", (req, socket) => {
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.on("error", () => {});
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.write(Buffer.concat([Buffer.from([0x81, 5]), Buffer.from("hello")]));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());

function ctxFor(env: "staging" | "production") {
  const cfg: TripwireConfig = { name: "browser-test", targets: [{ url: base, env }], rateLimitPerSecond: 50 };
  const run = startRun(mkdtempSync(join(tmpdir(), "tw-browser-")), cfg, { kind: "test" });
  return { run, ctx: agentContext(run, "t") };
}
const call = (ctx: ReturnType<typeof agentContext>, name: string, input: unknown) => executeTool(allTools, name, input, ctx);
const title = (ctx: ReturnType<typeof agentContext>) => ctx.browser.page!.title();

test("dialogs: dismissed by default and reported, accepted on request, prompt text and alerts", { timeout: 60_000 }, async () => {
  const { ctx } = ctxFor("staging");
  try {
    assert.ok((await call(ctx, "browser.open", { url: `${base}/dialogs` })).ok);
    const before = hits["/api/archive"] ?? 0;

    const no = await call(ctx, "browser.click", { target: { role: "button", name: "Archive" } });
    assert.ok(no.ok, no.output);
    assert.match(no.output, /confirm dialog opened .*Archive this item\?.*dismissed \(the default/s);
    assert.equal(await title(ctx), "kept");
    assert.equal(hits["/api/archive"] ?? 0, before);

    const yes = await call(ctx, "browser.click", { target: { role: "button", name: "Archive" }, dialog: "accept" });
    assert.match(yes.output, /It was accepted/);
    await ctx.browser.page!.waitForFunction(() => document.title === "archived");
    assert.equal(hits["/api/archive"], before + 1);

    const named = await call(ctx, "browser.click", { target: { role: "button", name: "Rename" }, dialog: "accept", promptText: "Court A" });
    assert.match(named.output, /prompt dialog .*accepted with the text \\?"Court A/s);
    assert.equal(await title(ctx), "name:Court A");

    const alerted = await call(ctx, "browser.click", { target: { role: "button", name: "Save" } });
    assert.match(alerted.output, /alert dialog .*Saved\..*closed with OK/s);
    assert.equal(await title(ctx), "alerted");
    assert.equal(ctx.browser.dialogs.length, 4);
  } finally { await ctx.browser.close(); }
});

test("dialogs: on production a confirm is never accepted, even when asked", { timeout: 60_000 }, async () => {
  const { ctx } = ctxFor("production");
  try {
    assert.ok((await call(ctx, "browser.open", { url: `${base}/dialogs` })).ok);
    const before = hits["/api/archive"] ?? 0;
    const r = await call(ctx, "browser.click", { target: { role: "button", name: "Archive" }, dialog: "accept" });
    assert.match(r.output, /not allowed on production/);
    assert.equal(await title(ctx), "kept");
    assert.equal(hits["/api/archive"] ?? 0, before);
  } finally { await ctx.browser.close(); }
});

test("layout: a button cut off by an overflow-hidden bar is reported, and clicking it warns", { timeout: 60_000 }, async () => {
  const { ctx } = ctxFor("staging");
  try {
    assert.ok((await call(ctx, "browser.open", { url: `${base}/bar`, viewport: "375x812" })).ok);
    const scan = await call(ctx, "layout.check", { label: "bar-375" });
    assert.ok(scan.ok, scan.output);
    const res = JSON.parse(scan.output);
    const cut = res.issues.find((i: { issue: string; element: string }) => i.issue === "cut-off");
    assert.ok(cut, scan.output);
    assert.match(cut.element, /button "Confirm"/);
    assert.match(cut.detail, /div\.bar has overflow: hidden/);
    assert.equal(res.saved.length, 2);

    const click = await call(ctx, "browser.click", { target: { role: "button", name: "Confirm" } });
    assert.ok(click.ok, click.output);
    assert.match(click.output, /A person could not do this at 375x812/);

    // Same page on desktop: nothing to report, and no warning on the click.
    assert.ok((await call(ctx, "browser.open", { url: `${base}/bar`, viewport: "1440x900" })).ok);
    assert.deepEqual(JSON.parse((await call(ctx, "layout.check", { label: "bar-1440" })).output).issues, []);
    assert.doesNotMatch((await call(ctx, "browser.click", { target: { role: "button", name: "Confirm" } })).output, /could not do this/);
  } finally { await ctx.browser.close(); }
});

test("layout: sideways scrolling and covered controls", { timeout: 60_000 }, async () => {
  const { ctx } = ctxFor("staging");
  try {
    await call(ctx, "browser.open", { url: `${base}/wide`, viewport: "375x812" });
    const wide = JSON.parse((await call(ctx, "layout.check", { label: "wide" })).output);
    const over = wide.issues.find((i: { issue: string }) => i.issue === "page-overflow");
    assert.ok(over, JSON.stringify(wide));
    assert.match(over.detail, /225px wider than the 375px screen.*div\.banner/);

    await call(ctx, "browser.goto", { url: "/covered" });
    const covered = JSON.parse((await call(ctx, "layout.check", { label: "covered" })).output);
    const hit = covered.issues.find((i: { issue: string }) => i.issue === "covered");
    assert.ok(hit, JSON.stringify(covered));
    assert.match(hit.detail, /div\.promo sits on top/);
  } finally { await ctx.browser.close(); }
});

test("engines: chromium is found, and a missing engine fails with a plain message", { timeout: 60_000 }, async () => {
  const engines = await browserEngines();
  assert.equal(engines.chromium, true);
  const missing = ENGINES.find((e) => !engines[e]);
  if (!missing) return; // every engine is installed on this machine
  const { run } = ctxFor("staging");
  const s = new BrowserSession({ agentId: "t", runDir: run.dir, guard: run.guard, rate: run.rate, kill: run.kill });
  await assert.rejects(s.open(`${base}/dialogs`, missing), new RegExp(`${missing} is not installed on this machine.*Not run.*tripwire browsers install ${missing}`, "s"));
  assert.equal(s.isOpen(), false);
});

test("allowlist holds in every installed engine: requests, frames, beacons, streams, WebSockets, workers and service workers never leave", { timeout: 240_000 }, async () => {
  // Same host as the allowed target, different port: only port-exact allowlisting stops this.
  // Any connection at all counts, so a request cut off halfway is still caught.
  let outsideHits = 0;
  const outsider = createServer((_, res) => res.end("outside"));
  outsider.on("connection", (socket) => { outsideHits++; socket.on("error", () => {}); });
  await new Promise<void>((r) => outsider.listen(0, "127.0.0.1", r));
  const OUT = `127.0.0.1:${(outsider.address() as { port: number }).port}`;
  const engines = await browserEngines();
  try {
    for (const engine of ENGINES.filter((e) => engines[e])) {
      const { ctx } = ctxFor("staging");
      try {
        const open = await call(ctx, "browser.open", { url: `${base}/dialogs`, browser: engine });
        assert.ok(open.ok, `${engine}: ${open.output}`);
        const hello = await ctx.browser.page!.evaluate(async (out) => {
          const worker = (code: string) => new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
          await fetch(`http://${out}/fetch`).catch(() => {});
          const img = new Image(); img.src = `http://${out}/pixel.png`;
          const frame = document.createElement("iframe"); frame.src = `http://${out}/frame`; document.body.append(frame);
          try { navigator.sendBeacon(`http://${out}/beacon`, "x"); } catch {}
          try { new EventSource(`http://${out}/events`); } catch {}
          try { new WebSocket(`ws://${out}/ws`); } catch {}
          // Workers and service workers: context.route cannot see their WebSockets, the network guard can.
          worker(`fetch("http://${out}/worker-fetch").catch(() => {}); try { new WebSocket("ws://${out}/worker-ws"); } catch (e) {}`);
          await navigator.serviceWorker?.register(`/sw.js?out=${out}`).catch(() => {});
          // A WebSocket to the allowed origin still connects.
          const got = await new Promise<string>((r) => {
            const ws = new WebSocket(`ws://${location.host}/live`);
            ws.onmessage = (e) => r(String(e.data)); ws.onerror = () => r("error"); setTimeout(() => r("timeout"), 4_000);
          });
          await new Promise((r) => setTimeout(r, 1_500));
          return got;
        }, OUT);
        assert.equal(outsideHits, 0, `${engine}: a connection reached a server outside the allowlist`);
        assert.equal(hello, "hello", `${engine}: a WebSocket to the allowed origin should still work`);
        assert.ok(ctx.browser.network.some((n) => n.blocked?.includes("network guard")), `${engine}: the network guard reports what it stopped`);
        assert.ok((await call(ctx, "browser.click", { target: { role: "button", name: "Save" } })).ok, `${engine}: page still usable`);
      } finally { await ctx.browser.close(); }
    }
  } finally { await new Promise<void>((r) => outsider.close(() => r())); }
});
