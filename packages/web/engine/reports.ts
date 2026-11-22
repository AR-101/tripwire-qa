// Reports from the dashboard: bring a run's report up to date (bug clips, bug files, report.html,
// report.pdf), download a PDF whose links open files through this dashboard, and download the
// developer handoff pack. One build per run at a time; a second request waits for the first.
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildHandoffPack, buildReport, exportPdf, packName, readClips, writeFeedback, type Feedback } from "@tripwire/core";
import { db } from "./db.ts";
import { HttpError, runDir } from "./paths.ts";
import { summarize } from "./runs.ts";

const locks = new Map<string, Promise<unknown>>();

/** Runs `fn` after any build already going for this run. */
export function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(id, next);
  void next.catch(() => {}).finally(() => { if (locks.get(id) === next) locks.delete(id); });
  return next;
}

export async function feedbackOf(id: string): Promise<Feedback> {
  const rows = await db().feedback.findMany({ where: { runId: id } }).catch(() => []);
  return Object.fromEntries(rows.map((r) => [r.findingId, { verdict: r.verdict === "not_a_bug" ? "not_a_bug" : "confirmed", reason: r.reason }]));
}

function finishedRun(id: string) {
  const dir = runDir(id);
  if (!existsSync(join(dir, "run.json"))) throw new HttpError(404, "no such run");
  if (summarize(id).status === "running") throw new HttpError(409, "This run is still going. Its report builds itself when the run finishes.");
  return dir;
}

/** Rebuilds clips, bug files, report.html and report.pdf. */
export async function buildRunReport(id: string, opts: { pdf?: boolean } = {}) {
  const dir = finishedRun(id);
  const feedback = await feedbackOf(id);
  try { writeFeedback(dir, feedback); } catch { /* read-only folder: the dashboard still has it */ }
  const r = await serial(id, () => buildReport(dir, { pdf: opts.pdf !== false, feedback }));
  return {
    clips: r.clips.length, skippedClips: r.skippedClips, ffmpeg: r.ffmpeg, bugFiles: r.bugFiles,
    pdf: r.pdf ? { pages: r.pdf.pages, bytes: r.pdf.bytes } : null, errors: r.errors,
  };
}

/** Status for the report screen: what exists and when it was last built. */
export function reportStatus(id: string) {
  const dir = runDir(id);
  const at = (f: string) => (existsSync(join(dir, f)) ? statSync(join(dir, f)).mtime.toISOString() : null);
  return { html: at("report.html"), pdf: at("report.pdf"), clips: readClips(dir), building: locks.has(id) };
}

const attachment = (name: string) => `attachment; filename="${name.replace(/[^\w.-]/g, "_")}"`;

function sendFile(res: ServerResponse, file: string, type: string, name: string, cleanup: () => void) {
  const size = statSync(file).size;
  res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Content-Disposition": attachment(name), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  const stream = createReadStream(file);
  stream.on("close", cleanup);
  stream.on("error", () => { cleanup(); res.destroy(); });
  stream.pipe(res);
}

/**
 * A fresh PDF for download. Its links point at this dashboard's copy of the run's files, so they
 * open while the dashboard runs; report.pdf in the run folder (and in the pack) uses relative links.
 */
export async function sendPdf(id: string, req: IncomingMessage, res: ServerResponse) {
  const dir = finishedRun(id);
  const feedback = await feedbackOf(id);
  // server.ts only lets 127.0.0.1 / localhost Host headers through, so this stays a local link.
  const origin = `http://${req.headers.host ?? "127.0.0.1:4700"}`;
  const tmp = mkdtempSync(join(tmpdir(), "tripwire-pdf-"));
  const out = join(tmp, "report.pdf");
  try {
    await serial(id, async () => {
      // Clips and bug files first, so the PDF has the latest of both (both reuse what is current).
      await buildReport(dir, { pdf: false, feedback });
      await exportPdf(dir, { out, links: `${origin}/api/runs/${id}/files/`, feedback });
    });
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  const name = packName(dir).replace(/\.zip$/, ".pdf");
  sendFile(res, out, "application/pdf", name, () => rmSync(tmp, { recursive: true, force: true }));
}

/** The handoff zip. The report is brought up to date first, report.pdf included. */
export async function sendPack(id: string, traces: boolean, res: ServerResponse) {
  const dir = finishedRun(id);
  const feedback = await feedbackOf(id);
  const tmp = mkdtempSync(join(tmpdir(), "tripwire-pack-"));
  let pack: ReturnType<typeof buildHandoffPack>;
  try {
    pack = await serial(id, async () => {
      await buildReport(dir, { pdf: true, feedback });
      return buildHandoffPack(dir, { out: join(tmp, packName(dir, traces)), traces, feedback });
    });
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  sendFile(res, pack.file, "application/zip", pack.name, () => rmSync(tmp, { recursive: true, force: true }));
}
