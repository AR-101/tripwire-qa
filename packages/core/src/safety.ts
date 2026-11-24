// Safety layer (spec section 8), enforced in code for every tool call:
// allowlist, environment rules, rate limit, kill switch and the test-account vault.
import { checkUrl, type Env, type TripwireConfig } from "./config.ts";

export class BlockedError extends Error {
  constructor(reason: string) { super(`BLOCKED: ${reason}`); }
}

// ---------- allowlist + environment ----------

/** Words that mark an action as a payment, deletion or outgoing message. */
export const DESTRUCTIVE = /\b(pay|pay now|purchase|buy|checkout|place order|confirm (order|payment|booking)|delete|remove|destroy|cancel (booking|order|subscription|account)|refund|unsubscribe|send|send email|invite|transfer|withdraw|deactivate|close account)\b/i;
const PROD_BLOCKED_PATH = /(pay|checkout|order|payment|charge|delete|cancel|refund|email|invite|send|transfer|withdraw|account\/close|unsubscribe)/i;

export class Guard {
  readonly cfg: TripwireConfig;
  constructor(cfg: TripwireConfig) { this.cfg = cfg; }

  /** Throws unless the URL's origin is an allowed target. Returns the target's environment. */
  url(url: string): Env {
    const r = checkUrl(url, this.cfg);
    if (!r.allowed) throw new BlockedError(r.reason);
    return r.target?.env ?? "staging";
  }

  isAllowed(url: string): boolean {
    return url.startsWith("data:") || url.startsWith("blob:") || checkUrl(url, this.cfg).allowed;
  }

  /** Should a request the page itself makes go through? (route-level check for browsers). */
  request(url: string, method: string): { ok: boolean; reason?: string } {
    if (url.startsWith("data:") || url.startsWith("blob:")) return { ok: true };
    const r = checkUrl(url, this.cfg);
    if (!r.allowed) return { ok: false, reason: r.reason };
    if (r.target?.env === "production") {
      const m = method.toUpperCase();
      if (m === "DELETE") return { ok: false, reason: "DELETE requests are blocked on production targets" };
      if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS" && PROD_BLOCKED_PATH.test(new URL(url).pathname)) {
        return { ok: false, reason: `${m} ${new URL(url).pathname} looks like a payment, deletion or outgoing message; blocked on production` };
      }
    }
    return { ok: true };
  }

  /** Direct API calls: on production only read methods are allowed. */
  apiMethod(url: string, method: string) {
    const env = this.url(url);
    const m = method.toUpperCase();
    if (env === "production" && !["GET", "HEAD", "OPTIONS"].includes(m)) throw new BlockedError(`${m} requests are not allowed on production targets`);
    return env;
  }

  /** Browser clicks on production: no payments, deletions or outgoing messages. */
  click(env: Env, accessibleName: string) {
    if (env === "production" && DESTRUCTIVE.test(accessibleName)) {
      throw new BlockedError(`"${accessibleName}" looks like a payment, deletion or message; that action is not allowed on production`);
    }
  }

  /** Per-target request rate. Production is capped at 2/s so nothing resembles a load test. */
  ratePerSecond(env: Env) {
    const r = this.cfg.rateLimitPerSecond ?? 5;
    return env === "production" ? Math.min(r, 2) : r;
  }
}

// ---------- rate limit ----------

/** Simple per-origin pacing shared by every agent in the process. */
export class RateLimiter {
  private next = new Map<string, number>();
  async take(url: string, perSecond: number, signal?: AbortSignal) {
    const o = new URL(url).origin;
    const gap = 1000 / Math.max(perSecond, 0.1);
    const now = Date.now();
    const slot = Math.max(now, this.next.get(o) ?? 0);
    this.next.set(o, slot + gap);
    const wait = slot - now;
    if (wait > 0) await sleep(wait, signal);
  }
}

export function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });
}

// ---------- kill switch ----------

/** One per run. kill() aborts every agent loop and closes every browser at once. */
export class KillSwitch {
  private ctrl = new AbortController();
  private closers = new Set<() => Promise<unknown> | unknown>();
  reason?: string;
  get signal() { return this.ctrl.signal; }
  get killed() { return this.ctrl.signal.aborted; }

  /** Registers something to close on kill; returns an unregister function. */
  register(close: () => Promise<unknown> | unknown) {
    this.closers.add(close);
    return () => this.closers.delete(close);
  }

  async kill(reason = "stopped by user") {
    if (this.killed) return;
    this.reason = reason;
    this.ctrl.abort(new Error(`Run stopped: ${reason}`));
    await Promise.allSettled([...this.closers].map(async (c) => c()));
    this.closers.clear();
  }

  check() { if (this.killed) throw new Error(`Run stopped: ${this.reason}`); }
}

// ---------- test-account vault ----------

export interface TestAccount { role: string; email: string; password: string; [k: string]: string }

/**
 * Agents see account roles and emails, never passwords. They write
 * {{account.<role>.password}} in a tool input; the vault fills it in at execution
 * time and redacts every secret from tool output and logs.
 */
export class Vault {
  private accounts: TestAccount[];
  constructor(accounts: TestAccount[] = []) { this.accounts = accounts; }

  static fromConfig(cfg: TripwireConfig, env = process.env) {
    let list: unknown = cfg.testAccounts ?? env.TRIPWIRE_TEST_ACCOUNTS ?? [];
    // "env:NAME" reads the JSON list from the environment (.env), so passwords stay out of the config.
    const ref = typeof list === "string" ? /^env:([A-Za-z_][A-Za-z0-9_]*)$/.exec(list.trim()) : null;
    if (ref) list = env[ref[1]] ?? [];
    if (typeof list === "string") { try { list = JSON.parse(list); } catch { list = []; } }
    if (!Array.isArray(list)) list = [];
    return new Vault((list as TestAccount[]).filter((a) => a?.role && a?.email));
  }

  /** What an agent may know: roles and emails. */
  describe() { return this.accounts.map((a) => ({ role: a.role, email: a.email, password: `{{account.${a.role}.password}}` })); }

  private secrets() { return this.accounts.map((a) => a.password).filter((p) => p && p.length >= 3); }

  /** Replaces {{account.role.field}} placeholders. Unknown roles are an error: no invented credentials. */
  fill<T>(value: T): T {
    if (typeof value === "string") {
      return value.replace(/\{\{\s*account\.([^{}]+?)\.(\w+)\s*\}\}/g, (_, role: string, field: string) => {
        const a = this.accounts.find((x) => x.role === role.trim());
        if (!a || a[field] === undefined) throw new BlockedError(`no test account "${role}" with field "${field}". Use only accounts from the project's test-account vault.`);
        return a[field];
      }) as T;
    }
    if (Array.isArray(value)) return value.map((v) => this.fill(v)) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.fill(v)])) as T;
    return value;
  }

  /** The opposite of fill: a typed password becomes its {{account.role.password}} placeholder again, so it can be saved and filled later. */
  unfill(text: string): string {
    let out = text;
    for (const a of this.accounts) {
      if (!a.password) continue;
      const ph = `{{account.${a.role}.password}}`;
      if (out === a.password) out = ph; else if (a.password.length >= 3) out = out.split(a.password).join(ph);
    }
    return out;
  }

  /** Removes every secret value from text before it reaches a model, a log or a report. */
  redact(text: string): string {
    let out = text;
    for (const s of this.secrets()) out = out.split(s).join("[secret]");
    return out;
  }
}
