// One call that brings a run folder's report up to date, used by App mode at the end of a run,
// by `tripwire report` (Claude Code mode) and by the dashboard. In order: bug clips, bug files,
// report.html, report.pdf. A step that fails is reported and the rest still run.
import { makeClips, readClips, type Clip } from "./clips.ts";
import { writeBugFiles, type Feedback } from "./bugfile.ts";
import { renderReport } from "./report.ts";
import { exportPdf } from "./pdf.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { writeTimeSaved } from "./timesaved.ts";

export interface BuildResult {
  clips: Clip[];
  skippedClips: { findingId: string; reason: string }[];
  ffmpeg: boolean;
  bugFiles: number;
  html: string;
  pdf: { file: string; pages: number; links: number; bytes: number } | null;
  errors: string[];
}

export async function buildReport(dir: string, opts: { pdf?: boolean; clips?: boolean; feedback?: Feedback; force?: boolean } = {}): Promise<BuildResult> {
  const errors: string[] = [];
  const msg = (e: unknown) => ((e as Error)?.message ?? String(e)).split("\n")[0].slice(0, 300);
  let clips: Clip[] = [], skippedClips: BuildResult["skippedClips"] = [], ffmpeg = true;
  if (opts.clips !== false) {
    try { const r = await makeClips(dir, { force: opts.force }); clips = r.clips; skippedClips = r.skipped; ffmpeg = r.ffmpeg; } catch (e) { errors.push(`clips: ${msg(e)}`); clips = readClips(dir); }
  } else clips = readClips(dir);
  let bugFiles = 0;
  try { bugFiles = writeBugFiles(dir, { feedback: opts.feedback, clips }).length; } catch (e) { errors.push(`bug files: ${msg(e)}`); }
  try { const root = join(dir, "..", ".."); writeTimeSaved(dir, existsSync(join(root, "tripwire.config.ts")) ? root : undefined); } catch (e) { errors.push(`time saved: ${msg(e)}`); }
  let html = "";
  try { html = renderReport(dir, { feedback: opts.feedback, clips }); } catch (e) { errors.push(`report.html: ${msg(e)}`); }
  let pdf: BuildResult["pdf"] = null;
  if (opts.pdf !== false) {
    try { pdf = await exportPdf(dir, { feedback: opts.feedback, clips }); } catch (e) { errors.push(`report.pdf: ${msg(e)}`); }
  }
  return { clips, skippedClips, ffmpeg, bugFiles, html, pdf, errors };
}
