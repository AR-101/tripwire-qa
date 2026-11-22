// Tripwire's network guard on its own, no browser needed: what it forwards and what it refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import { connect } from "node:net";
import { startEgressProxy } from "../src/index.ts";

const listen = async (s: Server) => { await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return `127.0.0.1:${(s.address() as { port: number }).port}`; };
const shut = (s: Server) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); });

/** One request through the proxy; resolves with status and body (CONNECT resolves on the reply line). */
function viaProxy(proxy: string, method: string, path: string): Promise<{ status: number; body: string }> {
  const { hostname, port } = new URL(proxy);
  return new Promise((resolve, reject) => {
    const req = request({ host: hostname, port, method, path });
    req.on("connect", (res, socket) => { socket.destroy(); resolve({ status: res.statusCode ?? 0, body: "" }); });
    req.on("response", (res) => { let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, body })); });
    req.on("error", reject);
    req.end();
  });
}

/** Raw bytes to the proxy; resolves with what came back once `done` says so (default: the first reply head). */
function raw(proxy: string, text: string, done = (got: string) => got.includes("\r\n\r\n")): Promise<string> {
  const { hostname, port } = new URL(proxy);
  return new Promise((resolve, reject) => {
    const s = connect(Number(port), hostname, () => s.write(text));
    let got = "";
    s.on("data", (c) => { got += c; if (done(got)) { s.destroy(); resolve(got); } });
    s.on("error", reject);
    s.on("close", () => resolve(got));
  });
}

test("network guard: forwards allowed origins and refuses everything else, tunnels and upgrades included", async () => {
  const inside = createServer((req, res) => res.end(`inside ${req.url}`));
  let outsideConnections = 0;
  const outside = createServer((_, res) => res.end("outside"));
  outside.on("connection", () => outsideConnections++);
  const IN = await listen(inside), OUT = await listen(outside);
  const stopped: string[] = [];
  const guard = await startEgressProxy((u) => new URL(u).host === IN, (what, kind) => stopped.push(`${kind} ${what}`));
  try {
    assert.deepEqual(await viaProxy(guard.server, "GET", `http://${IN}/page?x=1`), { status: 200, body: "inside /page?x=1" });
    assert.equal((await viaProxy(guard.server, "GET", `http://${OUT}/page`)).status, 403);
    assert.equal((await viaProxy(guard.server, "CONNECT", OUT)).status, 403);
    assert.equal((await viaProxy(guard.server, "CONNECT", IN)).status, 200);

    // An allowed tunnel carries traffic both ways.
    const tunnel = await raw(guard.server, `CONNECT ${IN} HTTP/1.1\r\nHost: ${IN}\r\n\r\nGET /through HTTP/1.1\r\nHost: ${IN}\r\nConnection: close\r\n\r\n`, (got) => got.includes("inside /through"));
    assert.match(tunnel, /^HTTP\/1\.1 200 Connection Established[\s\S]*inside \/through/);

    // WebSocket upgrades, in absolute form and in WebKit's form (path plus Host header).
    const ws = (line: string, host: string) => raw(guard.server, `${line}\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`); // gitleaks:allow (the sample nonce from the WebSocket spec, not a secret)
    assert.match(await ws(`GET http://${OUT}/ws HTTP/1.1`, OUT), /^HTTP\/1\.1 403/);
    assert.match(await ws("GET /ws HTTP/1.1", OUT), /^HTTP\/1\.1 403/);

    assert.equal(outsideConnections, 0, "nothing reached the server outside the allowlist");
    assert.deepEqual(stopped, [`request http://${OUT}/page`, `tunnel ${OUT}`, `upgrade http://${OUT}/ws`, `upgrade http://${OUT}/ws`]);
    assert.equal(guard.blocked.length, 4);
  } finally {
    await guard.close();
    await Promise.all([shut(inside), shut(outside)]);
  }
  // Closed means closed: the port no longer accepts connections.
  await assert.rejects(viaProxy(guard.server, "GET", `http://${IN}/`));
});
