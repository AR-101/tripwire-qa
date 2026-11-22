// Live stream of a run folder as Server-Sent Events. Works for any run, whoever drives it
// (this server, the CLI or a Claude Code session), because it only reads the files:
// events.jsonl (App mode), board.jsonl (both modes) and run.json.
// Each message id is a byte cursor ("e<events>.b<board>"), so a reconnecting browser
// resumes exactly where it left off (EventSource sends it back as Last-Event-ID).
import { closeSync, existsSync, openSync, readSync, statSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError, runDir } from "./paths.ts";
import { summarize } from "./runs.ts";

const BATCH = 250;

class Tail {
  private file: string;
  pos: number;
  private rest = Buffer.alloc(0);
  constructor(file: string, pos: number) { this.file = file; this.pos = pos; }
  /** Bytes of complete lines delivered so far (what a reconnect should resume from). */
  get committed() { return this.pos - this.rest.length; }
  read(): Record<string, unknown>[] {
    let size: number;
    try { size = statSync(this.file).size; } catch { return []; }
    if (size < this.pos) { this.pos = 0; this.rest = Buffer.alloc(0); }
    if (size === this.pos) return [];
    const buf = Buffer.alloc(Math.min(size - this.pos, 8 * 1024 * 1024));
    const fd = openSync(this.file, "r");
    try { readSync(fd, buf, 0, buf.length, this.pos); } finally { closeSync(fd); }
    this.pos += buf.length;
    const all = Buffer.concat([this.rest, buf]);
    const cut = all.lastIndexOf(0x0a);
    if (cut < 0) { this.rest = all; return []; }
    this.rest = all.subarray(cut + 1);
    return all.subarray(0, cut).toString("utf8").split("\n").flatMap((l) => {
      if (!l.trim()) return [];
      try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; }
    });
  }
}

export function streamRun(id: string, req: IncomingMessage, res: ServerResponse) {
  const dir = runDir(id);
  if (!existsSync(join(dir, "run.json"))) throw new HttpError(404, "no such run");
  const resume = String(req.headers["last-event-id"] ?? "");
  const m = /^e(\d+)\.b(\d+)$/.exec(resume);
  const events = new Tail(join(dir, "events.jsonl"), m ? Number(m[1]) : 0);
  const board = new Tail(join(dir, "board.jsonl"), m ? Number(m[2]) : 0);
  let runMtime = -1;
  let closed = false;

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 2000\n\n");

  const send = (event: string, data: unknown) => {
    if (closed) return;
    res.write(`id: e${events.committed}.b${board.committed}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const flush = (event: string, items: Record<string, unknown>[]) => {
    for (let i = 0; i < items.length; i += BATCH) send(event, items.slice(i, i + BATCH));
  };
  const tick = () => {
    if (closed) return;
    try {
      flush("events", events.read());
      flush("board", board.read());
      const mt = statSync(join(dir, "run.json")).mtimeMs;
      if (mt !== runMtime) { runMtime = mt; send("run", summarize(id)); }
    } catch { /* a file mid-write; the next tick picks it up */ }
  };

  tick();
  send("ready", { resumed: !!m });
  let pending: NodeJS.Timeout | undefined;
  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(dir, () => { if (!pending) pending = setTimeout(() => { pending = undefined; tick(); }, 80); });
    watcher.on("error", () => {});
  } catch { /* polling below still works */ }
  const poll = setInterval(tick, 1000);
  // The live status (running, interrupted) can change without a file change.
  const status = setInterval(() => send("run", summarize(id)), 5000);
  const ping = setInterval(() => { if (!closed) res.write(": ping\n\n"); }, 15000);
  const stop = () => {
    if (closed) return;
    closed = true;
    clearInterval(poll); clearInterval(status); clearInterval(ping);
    if (pending) clearTimeout(pending);
    watcher?.close();
  };
  req.on("close", stop);
  res.on("close", stop);
}
