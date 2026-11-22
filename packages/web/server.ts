// Tripwire QA dashboard server. One port, on 127.0.0.1 only: /api/* (runs, the live
// stream, settings) is handled here in the same process that drives App-mode runs, and
// everything else goes to Next.js. Start it with `pnpm dashboard` from the repo root.
//
// Local does not mean unguarded: a web page in another tab could still try to reach this
// port. So requests must name this server in their Host header (stops DNS rebinding), and
// anything that changes state must come from this dashboard's own pages (Origin check)
// with a JSON body (a cross-site form cannot send one without a CORS preflight, which is never granted).
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import next from "next";
import { WEB_DIR } from "./engine/paths.ts";
import { migrate } from "./engine/db.ts";
import { applyToEnv } from "./engine/settings.ts";
import { syncConfigProject } from "./engine/projects.ts";
import { handleApi, sendJson } from "./engine/api.ts";
import { stopAll } from "./engine/runs.ts";

const prod = process.argv.includes("--prod");
const port = Number(process.env.TRIPWIRE_PORT ?? 4700);
const HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
const ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));

function refuse(req: IncomingMessage, res: ServerResponse) {
  const host = String(req.headers.host ?? "").toLowerCase();
  if (!HOSTS.has(host)) {
    res.writeHead(421, { "Content-Type": "text/plain" });
    res.end("This Tripwire dashboard only answers on 127.0.0.1 or localhost.");
    return true;
  }
  const write = !["GET", "HEAD", "OPTIONS"].includes(req.method ?? "GET");
  if (write && req.url?.startsWith("/api/")) {
    const origin = String(req.headers.origin ?? "");
    if (!ORIGINS.has(origin)) {
      sendJson(res, 403, { error: "Refused: changes must come from the dashboard itself." });
      return true;
    }
  }
  return false;
}

migrate();
await applyToEnv();
await syncConfigProject();

// Nothing but the target and the chosen AI provider is contacted: Next's own usage telemetry stays off.
process.env.NEXT_TELEMETRY_DISABLED ??= "1";
const app = next({ dev: !prod, dir: WEB_DIR, hostname: "127.0.0.1", port, turbopack: true });
const handle = app.getRequestHandler();
await app.prepare();
const upgrade = app.getUpgradeHandler();

const server = createServer((req, res) => {
  if (refuse(req, res)) return;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  if (req.url?.startsWith("/api/")) { void handleApi(req, res); return; }
  void handle(req, res);
});
server.on("upgrade", (req, socket, head) => {
  if (!HOSTS.has(String(req.headers.host ?? "").toLowerCase())) { socket.destroy(); return; }
  void upgrade(req, socket, head);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Tripwire QA dashboard: http://127.0.0.1:${port}${prod ? "" : " (development)"}`);
});

let closing = false;
const shutdown = async (signal: string) => {
  if (closing) return;
  closing = true;
  console.log(`\n${signal}: stopping any running test run and its browsers...`);
  await stopAll("the dashboard server stopped");
  server.close();
  await app.close().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
