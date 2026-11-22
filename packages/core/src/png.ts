// A small PNG reader for one job: turning a screenshot or a video frame into a tiny grayscale
// thumbnail, so a bug's screenshot can be matched to the second it appears in the session video.
// Handles what Playwright and ffmpeg write: 8-bit gray, gray+alpha, RGB and RGBA, not interlaced.
import { inflateSync } from "node:zlib";

export interface Gray { width: number; height: number; px: Uint8Array }

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** Decodes a PNG to 8-bit gray. Returns null for anything outside the supported subset. */
export function decodeGray(buf: Buffer): Gray | null {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  let off = 8, width = 0, height = 0, depth = 0, color = -1, interlace = 0;
  const idat: Buffer[] = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString("latin1", off + 4, off + 8), data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; color = data[9]; interlace = data[12]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const ch = CHANNELS[color];
  if (!width || !height || depth !== 8 || !ch || interlace !== 0 || !idat.length) return null;
  let raw: Buffer;
  try { raw = inflateSync(Buffer.concat(idat)); } catch { return null; }
  const stride = width * ch;
  if (raw.length < (stride + 1) * height) return null;
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      const i = x * ch;
      px[y * width + x] = ch >= 3 ? (cur[i] * 299 + cur[i + 1] * 587 + cur[i + 2] * 114) / 1000 : cur[i];
    }
    prev.set(cur);
  }
  return { width, height, px };
}

/**
 * Box-averages the top of an image down to w x h. `aspect` (height / width) crops a tall
 * full-page screenshot to the part a viewport of that shape shows first.
 */
export function thumbnail(img: Gray, w: number, h: number, aspect = h / w): Uint8Array {
  const srcH = Math.min(img.height, Math.max(1, Math.round(img.width * aspect)));
  const out = new Uint8Array(w * h);
  for (let ty = 0; ty < h; ty++) {
    const y0 = Math.floor((ty * srcH) / h), y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * srcH) / h));
    for (let tx = 0; tx < w; tx++) {
      const x0 = Math.floor((tx * img.width) / w), x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * img.width) / w));
      let sum = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += img.px[y * img.width + x];
      out[ty * w + tx] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/**
 * How many pixels of two same-size thumbnails differ by more than `threshold` levels. Video compression
 * moves pixels by a few levels; a changed word moves a cluster of them by far more, so this separates
 * "the same screen" from "almost the same screen" where an average difference would not.
 */
export function strongPixels(a: Uint8Array, b: Uint8Array, threshold = 40): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > threshold) n++;
  return n;
}
