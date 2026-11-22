// Serves files from inside one run folder: screenshots, videos (with Range so they seek),
// traces, saved scans and the HTML report. Paths are checked so nothing outside the run
// folder can be read. HTML and SVG are served in a CSP sandbox: report text can quote the
// page under test, and none of it may run as script on the dashboard's origin.
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, runDir } from "./paths.ts";

const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".webm": "video/webm", ".mp4": "video/mp4", ".zip": "application/zip", ".pdf": "application/pdf",
  ".json": "application/json; charset=utf-8", ".jsonl": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8", ".har": "application/json; charset=utf-8",
};
const SANDBOXED = new Set([".html", ".svg"]);

export function resolveRunFile(id: string, rel: string) {
  const dir = runDir(id);
  let decoded: string;
  try { decoded = decodeURIComponent(rel); } catch { throw new HttpError(400, "bad path"); }
  if (!decoded || decoded.includes("\0") || /(^|[\\/])\.\.([\\/]|$)/.test(decoded) || /^[\\/]|^[a-z]:/i.test(decoded)) throw new HttpError(400, "bad path");
  const full = normalize(join(dir, decoded));
  if (!full.startsWith(dir + sep)) throw new HttpError(400, "bad path");
  // Saved login sessions (tripwire http --session) and other dot folders are never served.
  if (full.slice(dir.length + 1).split(sep).some((part) => part.startsWith("."))) throw new HttpError(404, "no such file");
  if (!existsSync(full) || !statSync(full).isFile()) throw new HttpError(404, "no such file");
  return full;
}

export function serveRunFile(id: string, rel: string, req: IncomingMessage, res: ServerResponse) {
  const file = resolveRunFile(id, rel);
  const ext = extname(file).toLowerCase();
  const type = TYPES[ext] ?? "application/octet-stream";
  const size = statSync(file).size;
  const headers: Record<string, string | number> = {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
    "Accept-Ranges": "bytes",
  };
  if (SANDBOXED.has(ext)) headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; font-src 'self' data:";
  if (type === "application/octet-stream" || ext === ".zip" || ext === ".har") headers["Content-Disposition"] = `attachment; filename="${file.split(/[\\/]/).pop()!.replace(/[^\w.-]/g, "_")}"`;
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  if (range && size > 0) {
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    if (!range[1] && !range[2]) { start = 0; end = size - 1; }
    if (start < 0 || start >= size || end < start) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return res.end();
    }
    end = Math.min(end, size - 1);
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") return res.end();
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": size });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
}
