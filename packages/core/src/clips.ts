// Bug clips: for each confirmed bug (and each one waiting for review), cut the agent's session
// video down to the reproduction, so a developer watches half a minute instead of five.
//
// Where the bug is in a video:
// 1. The run's own logs say when each piece of evidence was saved and by which agent (steps.jsonl),
//    and when each session video started (evidence/videos/<agent>/sessions.jsonl).
// 2. That wall-clock guess is only roughly right: Playwright stretches its video timeline when the page
//    paints faster than 25 frames a second, and older runs have no start time at all. So each evidence
//    screenshot is matched against the video's frames around the guess, and the clip is anchored on the
//    frame where the screenshot's state first appears. Without a match, the clip keeps extra slack.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { boardState } from "./board.ts";
import { cutClip, findFfmpeg, grabFrame, thumbFrames, videoInfo } from "./media.ts";
import { decodeGray, strongPixels, thumbnail } from "./png.ts";

export interface VideoSession { agent: string; file: string; start: number; end: number; seconds: number; width: number; height: number; estimated: boolean }
export interface Moment { at: number; agent: string; path: string }
export interface Clip {
  findingId: string;
  /** Run-relative path of the clip, e.g. evidence/clips/F-003.webm */
  file: string;
  /** The session video it was cut from, and where in it (seconds). */
  source: string;
  from: number;
  to: number;
  seconds: number;
  agent: string;
  /** Seconds into the clip where the bug's evidence is on screen. */
  moments: number[];
  /** True when every moment was placed by matching a screenshot to the video's frames. */
  matched: boolean;
  /** A still of the clip where the bug shows (evidence/clips/F-003.png), for posters and the PDF. */
  poster?: string;
}

/** Seconds of lead-in before the first evidence, tail after the last, and the clip length limits. */
export const CLIP = { leadIn: 40, tail: 3, slack: 6, min: 8, max: 75 } as const;

const isReviewer = (agent: string) => /^reviewer(-\d+)?$/.test(agent);
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The window to cut, in seconds into one session video. Pure, so it is easy to test.
 * Ends a few seconds after the last evidence; starts up to CLIP.leadIn earlier, but never before
 * evidence of a different finding saved earlier in the same video (that was the previous job).
 * `slack` widens the end when the moments are estimates rather than matched frames.
 */
export function clipWindow(mine: number[], others: number[], seconds: number, slack = 0) {
  if (!mine.length) return null;
  const times = [...mine].sort((a, b) => a - b);
  const first = times[0], last = times[times.length - 1];
  const prevOther = Math.max(-Infinity, ...others.filter((o) => o < first - 0.05));
  let from = Math.max(0, first - CLIP.leadIn, prevOther + 0.5);
  const to = Math.min(seconds, last + CLIP.tail + slack);
  if (to - from > CLIP.max) from = to - CLIP.max;
  if (to - from < CLIP.min) from = Math.max(0, to - CLIP.min);
  if (to <= from) return null;
  return { from: round(from), to: round(to), moments: times.filter((t) => t >= from && t <= to).map((t) => round(t - from)) };
}

/** Prefers a Reviewer's session (a clean re-run from a fresh start), then the finder's, then the busiest. */
export function chooseSession<S extends { agent: string; start: number }>(finder: string, groups: Map<S, unknown[]>): S | null {
  const rank = (s: S) => (isReviewer(s.agent) ? 0 : s.agent === finder ? 1 : 2);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1].length - a[1].length || a[0].start - b[0].start)[0]?.[0] ?? null;
}

/** Every evidence path the run's steps saved, with when the step finished and which agent ran it. */
export function evidenceMoments(dir: string): Map<string, Moment> {
  const out = new Map<string, Moment>();
  const file = join(dir, "steps.jsonl");
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let step: { at?: string; agentId?: string; output?: string; ok?: boolean };
    try { step = JSON.parse(line); } catch { continue; }
    if (!step.ok || !step.at || !step.agentId || typeof step.output !== "string") continue;
    const at = Date.parse(step.at);
    for (const m of step.output.matchAll(/evidence\/[\w@.\-/]+\.[a-z0-9]+/gi)) if (!out.has(m[0])) out.set(m[0], { at, agent: step.agentId, path: m[0] });
  }
  return out;
}

function sessionLog(file: string) {
  const open = new Map<string, number>(), close = new Map<string, number>();
  if (!existsSync(file)) return { open, close };
  for (const line of readFileSync(file, "utf8").split("\n")) {
    try {
      const e = JSON.parse(line) as { event?: string; file?: string; startedAt?: string; endedAt?: string };
      if (e.event === "open" && e.file && e.startedAt) open.set(e.file, Date.parse(e.startedAt));
      if (e.event === "close" && e.file && e.endedAt) close.set(e.file, Date.parse(e.endedAt));
    } catch { /* partial line */ }
  }
  return { open, close };
}

/** Every session video in the run with its start and end time. */
export async function videoSessions(dir: string, ff: string): Promise<VideoSession[]> {
  const root = join(dir, "evidence", "videos");
  if (!existsSync(root)) return [];
  const out: VideoSession[] = [];
  for (const agent of readdirSync(root)) {
    const agentDir = join(root, agent);
    if (!statSync(agentDir).isDirectory()) continue;
    const log = sessionLog(join(agentDir, "sessions.jsonl"));
    for (const name of readdirSync(agentDir).filter((f) => f.endsWith(".webm"))) {
      const rel = `evidence/videos/${agent}/${name}`;
      const abs = join(agentDir, name);
      const info = await videoInfo(ff, abs);
      if (!info) continue;
      const started = log.open.get(rel);
      if (started !== undefined) {
        out.push({ agent, file: rel, start: started, end: Math.max(log.close.get(rel) ?? 0, started + info.seconds * 1000), ...info, estimated: false });
      } else {
        // Older runs: the file is written while recording and closed with the session, so it ends at its mtime.
        const end = statSync(abs).mtimeMs;
        out.push({ agent, file: rel, start: end - info.seconds * 1000, end, ...info, estimated: true });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Thumbnail size for matching: 320 on the long side keeps a changed word visible. */
const thumbSize = (s: VideoSession) => {
  const w = s.width || 1440, h = s.height || 900, k = 320 / Math.max(w, h);
  return { w: Math.max(16, Math.round(w * k)), h: Math.max(16, Math.round(h * k)) };
};

/**
 * Finds where a screenshot appears in a session video, searching [guess - 12s, guess + 12s].
 * Returns the first second of the matching stretch of frames nearest the guess, or null without a
 * clear match. `diff` is how many thumbnail pixels still differed in the best frame.
 */
export async function matchScreenshot(ff: string, video: string, s: VideoSession, guess: number, shotFile: string): Promise<{ at: number; diff: number } | null> {
  if (!/\.png$/i.test(shotFile) || !existsSync(shotFile)) return null;
  const img = decodeGray(readFileSync(shotFile));
  // Same viewport width only: an element screenshot or another device size cannot be compared.
  if (!img || (s.width && Math.abs(img.width / s.width - 1) > 0.02)) return null;
  const { w, h } = thumbSize(s);
  const shot = thumbnail(img, w, h, h / w);
  const fps = 5, from = Math.max(0, guess - 12), len = Math.min(24, s.seconds - from);
  if (len <= 0.2) return null;
  const tmp = mkdtempSync(join(tmpdir(), "tw-frames-"));
  try {
    await thumbFrames(ff, video, tmp, from, len, w, h, fps);
    const frames = readdirSync(tmp).filter((f) => f.endsWith(".png")).sort();
    const diffs = frames.map((f) => { const g = decodeGray(readFileSync(join(tmp, f))); return g && g.px.length === shot.length ? strongPixels(g.px, shot) : shot.length; });
    if (!diffs.length) return null;
    const best = Math.min(...diffs);
    // The same screen leaves almost no strongly changed pixels; a screen that differs by one line of
    // text leaves a few hundred at this size. Past 0.12% the screenshot's state is not in this stretch.
    if (best > shot.length * 0.0012) return null;
    // Of the frames as close as the best one, take the stretch nearest the guess, and its first frame:
    // that is when the screenshot's state appeared on screen.
    const near = diffs.map((d, i) => (d <= best + 10 ? i : -1)).filter((i) => i >= 0);
    const runs: number[][] = [];
    for (const i of near) { const r = runs[runs.length - 1]; if (r && i === r[r.length - 1] + 1) r.push(i); else runs.push([i]); }
    const g = (guess - from) * fps;
    const pick = runs.sort((a, b) => Math.min(...a.map((i) => Math.abs(i - g))) - Math.min(...b.map((i) => Math.abs(i - g))))[0];
    return { at: round(from + pick[0] / fps), diff: best };
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const MANIFEST = "evidence/clips/clips.json";

export function readClips(dir: string): Clip[] {
  try {
    const m = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8")) as { clips?: Clip[] };
    return (m.clips ?? []).filter((c) => existsSync(join(dir, c.file))).map((c) => (c.poster && !existsSync(join(dir, c.poster)) ? { ...c, poster: undefined } : c));
  } catch { return []; }
}

/** The manifest is newer than everything clips depend on, and every clip in it is still there. */
function cached(dir: string): ClipResult | null {
  try {
    const m = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8")) as { clips?: Clip[]; skipped?: ClipResult["skipped"] };
    const at = statSync(join(dir, MANIFEST)).mtimeMs;
    const inputs = ["board.jsonl", "steps.jsonl"].map((f) => join(dir, f)).filter((f) => existsSync(f)).map((f) => statSync(f).mtimeMs);
    if (inputs.some((t) => t > at) || !(m.clips ?? []).every((c) => existsSync(join(dir, c.file)))) return null;
    return { clips: readClips(dir), skipped: m.skipped ?? [], ffmpeg: true };
  } catch { return null; }
}

export interface ClipResult { clips: Clip[]; skipped: { findingId: string; reason: string }[]; ffmpeg: boolean }

/**
 * Cuts (or reuses) one clip per confirmed bug and per finding waiting for review, and writes
 * evidence/clips/clips.json. Never throws for a single clip; problems come back in `skipped`.
 */
export async function makeClips(dir: string, opts: { force?: boolean } = {}): Promise<ClipResult> {
  if (!opts.force) { const hit = cached(dir); if (hit) return hit; }
  const board = boardState(dir).filter((f) => !f.duplicateOf);
  const wanted = board.filter((f) => f.type === "bug" || f.type === "needs_review");
  if (!wanted.length) return { clips: [], skipped: [], ffmpeg: true };
  const ff = await findFfmpeg();
  if (!ff) return { clips: readClips(dir), skipped: wanted.map((f) => ({ findingId: f.id, reason: "no ffmpeg found (Playwright's comes with `npx playwright install chromium`)" })), ffmpeg: false };
  const sessions = await videoSessions(dir, ff);
  const steps = evidenceMoments(dir);
  const momentOf = (path: string, agentHint: string): Moment | null => {
    const known = steps.get(path);
    if (known) return known;
    // No step for it (older runs, or a file added by hand): the file's own time and its name's agent prefix.
    const abs = join(dir, path);
    if (!/^evidence\//.test(path) || !existsSync(abs)) return null;
    const agent = sessions.map((s) => s.agent).filter((a) => path.startsWith(`evidence/${a}-`)).sort((a, b) => b.length - a.length)[0] ?? agentHint;
    return { at: statSync(abs).mtimeMs, agent, path };
  };
  const evidenceOf = new Map(board.map((f) => [f.id, (f.evidence ?? []).filter((e) => !/\.(webm|mp4|zip)$/i.test(e.path)).map((e) => momentOf(e.path, f.agent)).filter((m): m is Moment => !!m)]));
  const sessionOf = (m: Moment) => sessions.find((s) => {
    const pad = s.estimated ? 6000 : 1500;
    return s.agent === m.agent && m.at >= s.start - pad && m.at <= s.end + pad;
  });
  const guess = (s: VideoSession, at: number) => Math.min(s.seconds, Math.max(0, (at - s.start) / 1000));

  const previous = new Map(readClips(dir).map((c) => [c.findingId, c]));
  mkdirSync(join(dir, "evidence", "clips"), { recursive: true });
  const clips: Clip[] = [];
  const skipped: ClipResult["skipped"] = [];
  const jobs: (() => Promise<void>)[] = [];
  for (const f of wanted) {
    const mine = evidenceOf.get(f.id) ?? [];
    const groups = new Map<VideoSession, Moment[]>();
    for (const m of mine) { const s = sessionOf(m); if (s) groups.set(s, [...(groups.get(s) ?? []), m]); }
    const s = chooseSession(f.agent, groups);
    if (!s) { skipped.push({ findingId: f.id, reason: mine.length ? "no session video covers the moment its evidence was saved" : "no evidence with a time to anchor a clip" }); continue; }
    const placed: { at: number; guess: number; matched: boolean }[] = [];
    for (const m of groups.get(s)!) {
      const g = guess(s, m.at);
      const hit = await matchScreenshot(ff, join(dir, s.file), s, g, join(dir, m.path));
      placed.push(hit ? { at: hit.at, guess: g, matched: true } : { at: g, guess: g, matched: false });
    }
    // How far off the clock-based guesses were in this video, from the frames that matched; the same
    // correction then applies to the unmatched moments and to other findings' evidence in this video.
    const hits = placed.filter((p) => p.matched);
    const shift = hits.length ? hits.reduce((n, p) => n + (p.at - p.guess), 0) / hits.length : 0;
    for (const p of placed) if (!p.matched) p.at = Math.min(s.seconds, Math.max(0, p.guess + shift));
    const matched = hits.length === placed.length;
    const mineAt = new Set(groups.get(s)!.map((m) => m.path));
    const others = [...evidenceOf.entries()].filter(([id]) => id !== f.id).flatMap(([, ms]) => ms)
      .filter((o) => !mineAt.has(o.path) && sessionOf(o) === s).map((o) => guess(s, o.at) + shift);
    const win = clipWindow(placed.map((p) => p.at), others, s.seconds, matched ? 0 : CLIP.slack);
    if (!win) { skipped.push({ findingId: f.id, reason: "the evidence falls outside its session video" }); continue; }
    const clip: Clip = { findingId: f.id, file: `evidence/clips/${f.id}.webm`, source: s.file, from: win.from, to: win.to, seconds: round(win.to - win.from), agent: s.agent, moments: win.moments, matched, poster: `evidence/clips/${f.id}.png` };
    // The poster shows the last piece of evidence: that is the moment the bug is on screen.
    const posterAt = Math.max(0, Math.min(clip.seconds - 0.1, (win.moments[win.moments.length - 1] ?? clip.seconds * 0.6) + 0.3));
    const poster = async () => {
      try { await grabFrame(ff, join(dir, clip.file), join(dir, clip.poster!), posterAt, 1280); } catch { clip.poster = undefined; }
    };
    const old = previous.get(f.id);
    if (!opts.force && old && old.source === clip.source && Math.abs(old.from - clip.from) < 0.05 && Math.abs(old.to - clip.to) < 0.05 && existsSync(join(dir, clip.file))) {
      clips.push(clip);
      if (!existsSync(join(dir, clip.poster!))) jobs.push(poster);
      continue;
    }
    jobs.push(async () => {
      const tmp = join(dir, "evidence", "clips", `.${f.id}.${process.pid}.webm`);
      try {
        await cutClip(ff, join(dir, clip.source), tmp, clip.from, clip.seconds);
        renameSync(tmp, join(dir, clip.file));
        await poster();
        clips.push(clip);
      } catch (e) {
        try { unlinkSync(tmp); } catch { /* never written */ }
        skipped.push({ findingId: f.id, reason: (e as Error).message.slice(0, 200) });
      }
    });
  }
  // Two at a time: each encode already uses several cores.
  const queue = [...jobs];
  await Promise.all([0, 1].map(async () => { while (queue.length) await queue.shift()!(); }));
  clips.sort((a, b) => a.findingId.localeCompare(b.findingId));
  writeFileSync(join(dir, MANIFEST), JSON.stringify({ version: 1, note: "Bug clips cut by Tripwire QA from the agents' session videos.", clips, skipped }, null, 2));
  // Clips of findings that are no longer wanted (merged as duplicates, say) go.
  const keep = new Set(clips.flatMap((c) => [c.file, c.poster].filter(Boolean).map((p) => p!.split("/").pop())));
  for (const name of readdirSync(join(dir, "evidence", "clips"))) if (/^F-\d+\.(webm|png)$/.test(name) && !keep.has(name)) { try { unlinkSync(join(dir, "evidence", "clips", name)); } catch { /* in use */ } }
  return { clips, skipped, ffmpeg: true };
}
