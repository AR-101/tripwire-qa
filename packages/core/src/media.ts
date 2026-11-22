// Video helpers for bug clips. No extra download: Playwright installs a small ffmpeg next to its
// browsers (it records the session videos with it), and that build reads and writes WebM (VP9)
// and saves PNG frames, which is all a clip needs. TRIPWIRE_FFMPEG, or an ffmpeg on PATH, also work.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

/** Where Playwright keeps its downloads (same rules as Playwright's own registry). */
function playwrightCache(): string | null {
  const env = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (env === "0") {
    try { return join(dirname(playwrightCoreJson()), ".local-browsers"); } catch { return null; }
  }
  if (env) return env;
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "ms-playwright");
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "ms-playwright");
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "ms-playwright");
}

function playwrightCoreJson() {
  const pw = require.resolve("playwright/package.json");
  return createRequire(pw).resolve("playwright-core/package.json");
}

const EXE = process.platform === "win32" ? "ffmpeg-win64.exe" : process.platform === "darwin" ? "ffmpeg-mac" : "ffmpeg-linux";

/** Playwright's ffmpeg: the revision this Playwright expects first, then any other one installed. */
function playwrightFfmpeg(): string | null {
  const cache = playwrightCache();
  if (!cache || !existsSync(cache)) return null;
  const dirs: string[] = [];
  try {
    const browsers = JSON.parse(readFileSync(join(dirname(playwrightCoreJson()), "browsers.json"), "utf8")) as { browsers: { name: string; revision: string }[] };
    const rev = browsers.browsers.find((b) => b.name === "ffmpeg")?.revision;
    if (rev) dirs.push(`ffmpeg-${rev}`);
  } catch { /* fall back to whatever is installed */ }
  try {
    dirs.push(...readdirSync(cache).filter((d) => /^ffmpeg-\d+$/.test(d)).sort((a, b) => Number(b.slice(7)) - Number(a.slice(7))));
  } catch { return null; }
  for (const d of dirs) {
    const exe = join(cache, d, EXE);
    // realpath: on some Windows setups the cache folder is redirected, and the redirect target is what runs.
    if (existsSync(exe)) { try { return realpathSync.native(exe); } catch { return exe; } }
  }
  return null;
}

function run(file: string, args: string[], timeoutMs = 120_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      // A non-zero exit carries the exit code; a missing program carries a string such as ENOENT.
      const raw = (err as { code?: unknown } | null)?.code;
      const code = err ? (typeof raw === "number" ? raw : 1) : 0;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr || err?.message || "") });
    });
  });
}

let cached: Promise<string | null> | undefined;

/** Path to a usable ffmpeg, or null. Checked once per process. */
export function findFfmpeg(): Promise<string | null> {
  cached ??= (async () => {
    const candidates = [process.env.TRIPWIRE_FFMPEG, playwrightFfmpeg(), "ffmpeg"].filter((c): c is string => !!c);
    for (const c of candidates) {
      const r = await run(c, ["-hide_banner", "-version"], 15_000);
      if (r.code === 0 && /ffmpeg version/i.test(r.stdout + r.stderr)) return c;
    }
    return null;
  })();
  return cached;
}

/** Length (seconds) and frame size of a video, read from its header. */
export async function videoInfo(ff: string, file: string): Promise<{ seconds: number; width: number; height: number } | null> {
  // With no output file ffmpeg exits non-zero, but it has printed the header by then.
  const r = await run(ff, ["-hide_banner", "-i", file], 30_000);
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr);
  const size = /Video:.*?\b(\d{2,5})x(\d{2,5})\b/.exec(r.stderr);
  if (!m) return null;
  const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return seconds > 0 ? { seconds, width: size ? Number(size[1]) : 0, height: size ? Number(size[2]) : 0 } : null;
}

/**
 * Saves tiny grayscale frames of [from, from + seconds] at `fps` as dir/f0001.png and on.
 * Frame k (from 0) shows the video at from + k / fps.
 */
export async function thumbFrames(ff: string, src: string, dir: string, from: number, seconds: number, w: number, h: number, fps = 5): Promise<void> {
  const r = await run(ff, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-ss", Math.max(0, from).toFixed(2), "-i", src, "-t", seconds.toFixed(2),
    "-an", "-vf", `scale=${w}:${h}:flags=area,format=gray`, "-r", String(fps), "-f", "image2", `${dir}/f%04d.png`,
  ], 120_000);
  if (r.code !== 0) throw new Error(`ffmpeg could not read frames: ${r.stderr.trim().split("\n").pop() ?? "no output"}`);
}

/**
 * Cuts [from, from + seconds] out of a session video into a new WebM. The clip is re-encoded, so it
 * starts on the exact second (copying would snap to keyframes, which are seconds apart in these videos).
 * Constant quality keeps text sharp while the long still stretches cost almost nothing.
 */
export async function cutClip(ff: string, src: string, dst: string, from: number, seconds: number): Promise<void> {
  const r = await run(ff, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-ss", from.toFixed(2), "-i", src, "-t", seconds.toFixed(2),
    "-an", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-crf", "36", "-b:v", "0",
    dst,
  ], 180_000);
  if (r.code !== 0 || !existsSync(dst)) throw new Error(`ffmpeg could not cut the clip: ${r.stderr.trim().split("\n").pop() ?? "no output"}`);
}

/** Saves one frame of a video as PNG, optionally scaled down to `width` pixels wide. */
export async function grabFrame(ff: string, src: string, dst: string, at: number, width?: number): Promise<void> {
  const scale = width ? ["-vf", `scale='min(${width},iw)':-2:flags=lanczos`] : [];
  const r = await run(ff, ["-hide_banner", "-loglevel", "error", "-y", "-ss", Math.max(0, at).toFixed(2), "-i", src, ...scale, "-frames:v", "1", dst], 60_000);
  if (r.code !== 0 || !existsSync(dst)) throw new Error(`ffmpeg could not save a frame: ${r.stderr.trim().split("\n").pop() ?? "no output"}`);
}
