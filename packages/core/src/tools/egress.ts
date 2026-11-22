// Tripwire's network guard: the only way out for a browser Tripwire starts. All of the browser's
// traffic (pages, frames, workers, service workers and WebSockets) goes through this local proxy,
// which lets a connection through only when its origin is on the allowlist. context.route still
// applies the finer rules (production methods, pacing); this layer catches what route cannot see,
// such as a WebSocket opened inside a web worker.
// No dependencies, so the Claude Code mode launcher (scripts/mcp/playwright.mjs) loads it as well.
import { Agent, createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect, type Socket } from "node:net";

export type EgressKind = "request" | "tunnel" | "upgrade";

export interface EgressProxy {
  /** Address to hand to Playwright: launch({ proxy: { server } }). */
  readonly server: string;
  /** Every connection that was refused, oldest first. */
  readonly blocked: { what: string; kind: EgressKind }[];
  close(): Promise<void>;
}

// Headers that belong to one hop and are never forwarded.
const HOP = ["connection", "keep-alive", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

function forwardable(h: IncomingHttpHeaders): Record<string, string | string[]> {
  const named = String(h.connection ?? "").toLowerCase().split(",").map((s) => s.trim());
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(h)) if (v !== undefined && !HOP.includes(k) && !named.includes(k)) out[k] = v;
  return out;
}

/** "host:port" or "[v6]:port" from a CONNECT line. */
function authority(a: string): { host: string; port: number } | undefined {
  const m = /^(\[[0-9a-f:.]+\]|[^:/\s[\]]+):(\d{1,5})$/i.exec(a);
  return m ? { host: m[1], port: Number(m[2]) } : undefined;
}
const bare = (host: string) => host.replace(/^\[|\]$/g, "");
const REFUSAL = "Blocked by Tripwire: outside the allowlist";
const FORBIDDEN = `HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(REFUSAL)}\r\nconnection: close\r\n\r\n${REFUSAL}`;

/**
 * Starts the guard on 127.0.0.1 with a free port. `allow` receives an absolute http(s) URL.
 * A CONNECT tunnel (HTTPS, and WebSockets in most engines) is allowed when its host and port
 * belong to an allowed origin under either scheme, because the tunnel does not say which.
 */
export async function startEgressProxy(allow: (url: string) => boolean, onBlocked?: (what: string, kind: EgressKind) => void): Promise<EgressProxy> {
  const blocked: { what: string; kind: EgressKind }[] = [];
  const sockets = new Set<Socket>();
  const agent = new Agent({ keepAlive: true });
  const track = (s: Socket) => { sockets.add(s); s.on("close", () => sockets.delete(s)); s.on("error", () => {}); return s; };
  const refuse = (what: string, kind: EgressKind) => { blocked.push({ what, kind }); try { onBlocked?.(what, kind); } catch {} };
  const pipeBoth = (a: Socket, b: Socket) => { a.pipe(b); b.pipe(a); a.on("close", () => b.destroy()); b.on("close", () => a.destroy()); };
  const allowed = (url: string) => { try { return allow(url); } catch { return false; } };

  // Plain HTTP arrives as "GET http://host:port/path".
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (!/^http:\/\//i.test(url)) { res.writeHead(400, { "content-type": "text/plain" }).end("Tripwire network guard: not a proxy request"); return; }
    if (!allowed(url)) { refuse(url, "request"); res.writeHead(403, { "content-type": "text/plain" }).end(REFUSAL); return; }
    const u = new URL(url);
    const up = httpRequest({ agent, host: bare(u.hostname), port: Number(u.port || 80), method: req.method, path: u.pathname + u.search, headers: forwardable(req.headers) }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.statusMessage, forwardable(r.headers));
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on("connection", track);

  // HTTPS, and WebSockets in most engines, arrive as "CONNECT host:port".
  server.on("connect", (req, client: Socket, head: Buffer) => {
    const t = authority(req.url ?? "");
    if (!t || !(allowed(`http://${t.host}:${t.port}`) || allowed(`https://${t.host}:${t.port}`))) {
      refuse(req.url ?? "", "tunnel");
      client.end(FORBIDDEN);
      return;
    }
    const up = track(connect(t.port, bare(t.host)));
    up.once("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      pipeBoth(client, up);
    });
    up.on("error", () => client.destroy());
  });

  // A WebSocket sent as a plain proxy request with Upgrade: "GET http://host:port/ws", or in WebKit
  // "GET /ws" with the target in the Host header. Either way the check and the connection use the same host.
  server.on("upgrade", (req, client: Socket, head: Buffer) => {
    const raw = req.url ?? "";
    const url = /^(http|ws):\/\//i.test(raw) ? raw.replace(/^ws:/i, "http:")
      : raw.startsWith("/") && req.headers.host ? `http://${req.headers.host}${raw}` : "";
    if (!url || !allowed(url)) { refuse(url || raw, "upgrade"); client.end(FORBIDDEN); return; }
    const u = new URL(url);
    const up = track(connect(Number(u.port || 80), bare(u.hostname)));
    up.once("connect", () => {
      const lines = [`${req.method} ${u.pathname}${u.search} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) if (!/^proxy-/i.test(req.rawHeaders[i])) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) up.write(head);
      pipeBoth(client, up);
    });
    up.on("error", () => client.destroy());
  });

  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
  const { port } = server.address() as { port: number };
  return {
    server: `http://127.0.0.1:${port}`,
    blocked,
    close: () => new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      agent.destroy();
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
