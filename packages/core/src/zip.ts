// A small ZIP writer on Node's built-in zlib (deflate and crc32), so the handoff pack needs no
// extra dependency. Writes plain ZIP (no ZIP64): fine for packs under 4 GB and 65,535 files.
// Already-compressed files (images, video, traces, PDF) are stored as they are; text is deflated.
import { closeSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
  /** Path inside the archive, with forward slashes. */
  name: string;
  /** File on disk, or the bytes themselves. */
  file?: string;
  data?: Buffer | string;
  /** Defaults to the file's modified time, or now. */
  mtime?: Date;
}

const STORED_EXT = /\.(png|jpe?g|gif|webp|webm|mp4|zip|gz|pdf|woff2?)$/i;
const LIMIT = 0xffffffff;

function dosTime(d: Date) {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Archive names: forward slashes, no leading slash, no "..", no drive letters. */
export function safeZipName(name: string): string {
  const n = name.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!n || n.split("/").some((p) => p === ".." || p === "") || /^[a-z]:/i.test(n) || n.includes("\0")) throw new Error(`Unsafe name in zip: ${name}`);
  return n;
}

/**
 * Writes `entries` to `out` (through a temp file, renamed when complete).
 * Returns how many files went in and the archive size.
 */
export function writeZip(out: string, entries: ZipEntry[]): { files: number; bytes: number } {
  if (entries.length > 0xffff) throw new Error(`Too many files for a zip without ZIP64 (${entries.length}).`);
  const tmp = `${out}.${process.pid}.tmp`;
  const fd = openSync(tmp, "w");
  const central: Buffer[] = [];
  const seen = new Set<string>();
  let offset = 0;
  const put = (b: Buffer) => { writeSync(fd, b); offset += b.length; };
  try {
    for (const e of entries) {
      const name = safeZipName(e.name);
      if (seen.has(name)) continue;
      seen.add(name);
      const raw = e.data !== undefined ? (typeof e.data === "string" ? Buffer.from(e.data, "utf8") : e.data) : readFileSync(e.file!);
      if (raw.length >= LIMIT || offset >= LIMIT) throw new Error("The pack is over 4 GB; leave out the traces or the full session videos.");
      const store = STORED_EXT.test(name) || raw.length < 64;
      let body = store ? raw : deflateRawSync(raw, { level: 6 });
      let method = store ? 0 : 8;
      if (!store && body.length >= raw.length) { body = raw; method = 0; }
      const crc = crc32(raw) >>> 0;
      const { time, date } = dosTime(e.mtime ?? (e.file ? statSync(e.file).mtime : new Date()));
      const nameBuf = Buffer.from(name, "utf8");
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4); // version needed: 2.0
      local.writeUInt16LE(0x0800, 6); // names are UTF-8
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(date, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(raw.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      const at = offset;
      put(local); put(nameBuf); put(body);
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(0x031e, 4); // made by: Unix, 3.0 (so the mode bits below are read)
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(method, 10);
      cd.writeUInt16LE(time, 12);
      cd.writeUInt16LE(date, 14);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(body.length, 20);
      cd.writeUInt32LE(raw.length, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a regular file, rw-r--r--
      cd.writeUInt32LE(at, 42);
      central.push(cd, nameBuf);
    }
    const cdStart = offset;
    for (const b of central) put(b);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(seen.size, 8);
    end.writeUInt16LE(seen.size, 10);
    end.writeUInt32LE(offset - cdStart, 12);
    end.writeUInt32LE(cdStart, 16);
    put(end);
    closeSync(fd);
    renameSync(tmp, out);
    return { files: seen.size, bytes: offset };
  } catch (e) {
    try { closeSync(fd); } catch { /* already closed */ }
    try { unlinkSync(tmp); } catch { /* never written */ }
    throw e;
  }
}
