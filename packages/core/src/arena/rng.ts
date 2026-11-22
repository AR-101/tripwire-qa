// A small seeded random generator, so a deal of cards or a crowd can be repeated exactly.
// Same seed, same sequence, on every machine. Not for secrets.

/** Any string or number becomes a 32-bit seed (FNV-1a for strings). */
export function seedFrom(seed: string | number): number {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  let h = 2166136261;
  for (const c of String(seed)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export interface Rng { next(): number; int(max: number): number; pick<T>(list: readonly T[]): T; shuffle<T>(list: readonly T[]): T[] }

/** mulberry32: tiny, fast and well spread. */
export function rng(seed: string | number): Rng {
  let a = seedFrom(seed);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * max);
  return {
    next, int,
    pick: (list) => list[int(list.length)],
    shuffle: (list) => { const out = [...list]; for (let i = out.length - 1; i > 0; i--) { const j = int(i + 1); [out[i], out[j]] = [out[j], out[i]]; } return out; },
  };
}

/** A seed to record when the user gave none. */
export const freshSeed = () => Math.floor(Math.random() * 1_000_000);
