// One strict option parser for every tripwire command (no dependency).
// Each command declares its switches (--post), values (--budget 5 or --budget=5) and lists
// (--header a --header b). Anything else is an error that suggests the nearest option,
// so a typo never silently runs something different from what was asked.

export interface ArgSpec {
  /** On/off switches. */
  bool?: string[];
  /** Options that take one value. */
  value?: string[];
  /** Options that may repeat; values collect into a list. */
  list?: string[];
}
export interface Parsed {
  pos: string[];
  bool: Record<string, boolean>;
  val: Record<string, string>;
  list: Record<string, string[]>;
}

export class UsageError extends Error {}

function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** The closest known word, when it is close enough to be what was meant. */
export function nearest(word: string, known: string[]): string | undefined {
  let best: string | undefined, score = Infinity;
  for (const k of known) { const s = distance(word, k); if (s < score) { score = s; best = k; } }
  return best !== undefined && score <= Math.max(2, Math.floor(word.length / 3)) ? best : undefined;
}

export function parseArgs(argv: (string | undefined)[], spec: ArgSpec, command: string): Parsed {
  const bools = spec.bool ?? [], values = spec.value ?? [], lists = spec.list ?? [];
  const known = [...bools, ...values, ...lists];
  const out: Parsed = { pos: [], bool: {}, val: {}, list: {} };
  const args = argv.filter((x): x is string => x !== undefined);
  let rest = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (rest || !a.startsWith("--") || a === "--") { if (a === "--" && !rest) { rest = true; continue; } out.pos.push(a); continue; }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    const inline = eq > 0 ? a.slice(eq + 1) : undefined;
    if (bools.includes(name)) {
      if (inline !== undefined) throw new UsageError(`--${name} is a switch and takes no value (got --${name}=${inline}).`);
      out.bool[name] = true;
      continue;
    }
    if (values.includes(name) || lists.includes(name)) {
      let v = inline;
      if (v === undefined) {
        const next = args[i + 1];
        if (next === undefined || (next.startsWith("--") && next.length > 2)) throw new UsageError(`--${name} needs a value. Try \`tripwire ${command} --help\`.`);
        v = next; i++;
      }
      if (lists.includes(name)) (out.list[name] ??= []).push(v);
      else out.val[name] = v;
      continue;
    }
    const hint = nearest(name, known);
    throw new UsageError(`Unknown option --${name} for tripwire ${command}.${hint ? ` Did you mean --${hint}?` : ""} Try \`tripwire ${command} --help\`.`);
  }
  return out;
}

/** A number option inside a range, or the default. */
export function numberOpt(p: Parsed, name: string, o: { min?: number; max?: number; int?: boolean } = {}): number | undefined {
  const raw = p.val[name];
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || (o.int && !Number.isInteger(n))) throw new UsageError(`--${name} must be ${o.int ? "a whole number" : "a number"} (got "${raw}").`);
  if (o.min !== undefined && n < o.min) throw new UsageError(`--${name} must be at least ${o.min} (got ${n}).`);
  if (o.max !== undefined && n > o.max) throw new UsageError(`--${name} must be at most ${o.max} (got ${n}).`);
  return n;
}

/** One of a fixed set of words, or the default. */
export function choiceOpt<T extends string>(p: Parsed, name: string, choices: readonly T[], fallback?: T): T | undefined {
  const raw = p.val[name];
  if (raw === undefined) return fallback;
  if (!(choices as readonly string[]).includes(raw)) {
    const hint = nearest(raw, [...choices]);
    throw new UsageError(`--${name} is one of ${choices.join(", ")} (got "${raw}").${hint ? ` Did you mean ${hint}?` : ""}`);
  }
  return raw as T;
}
