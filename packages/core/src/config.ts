// Loads tripwire.config.ts and answers "is this URL allowed?".
// The allowlist is enforced here in code, not only in prompts.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type Env = "staging" | "preview" | "production";
export interface Target { url: string; env: Env }
export interface TripwireConfig {
  name: string;
  targets: Target[];
  testAccounts?: string | Record<string, unknown>[];
  criticalFlows?: string[];
  budgetUsd?: number;
  rateLimitPerSecond?: number;
  models?: Record<string, string>;
  /**
   * How to run the app from a checkout, for branch and PR runs without a preview deployment.
   * `{port}` in a command is replaced with the port (PORT is set too). PR runs start the head
   * and the base side by side on `prPorts` (default [port, port + 1]); both URLs must be targets.
   */
  local?: { install?: string; start?: string; port?: number; seed?: string; prPorts?: [number, number]; readyPath?: string; startTimeoutSec?: number };
  /** Where PR preview deployments come from: "github" (deployments API), "vercel", "netlify" or "render". */
  preview?: { provider: string; waitSec?: number };
  /**
   * Jira: where bugs go. No secrets here: JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN come from .env
   * (or Settings in the dashboard). One issue per bug, found again by its tripwire-<hash> label.
   */
  jira?: {
    project?: string;
    /** Default "Bug". */
    issueType?: string;
    /** Added to every issue, besides tripwire-<hash>. Default ["tripwire"]. */
    labels?: string[];
    /** Severity → Jira priority name. Default Critical: Highest, High: High, Medium: Medium, Low: Low. */
    priorities?: Partial<Record<"Critical" | "High" | "Medium" | "Low", string>>;
    /** Largest file attached, in MB. Default 10. */
    maxAttachmentMb?: number;
  };
  /**
   * MCP servers for tickets and run summaries (Linear, GitHub, Slack...). Never handed to testing
   * agents. Secrets as "env:NAME". See packages/core/src/mcp/client.ts for the shape.
   */
  mcp?: { servers?: Record<string, import("./mcp/client.ts").McpServerConfig> };
  /** REA for App mode Recon. Default on; false turns it off. */
  rea?: boolean;
  /** Set false to turn off the second engine (Selenium WebDriver re-checks of bugs and passes). Default on. */
  secondEngine?: boolean;
  /**
   * The bug challenge round: which bugs must survive a Skeptic's attack and a fresh reproduction
   * before they count as confirmed. "serious" (the default) is Critical and High; "all" is every
   * bug; "off" keeps the single review. Pull request runs use their base-branch check instead.
   */
  challenge?: "serious" | "all" | "off";
  /**
   * The video witness: in the challenge round, Gemini watches each surviving serious bug's clip and
   * says whether it really shows the bug, and when. On by default when a Gemini model is available.
   */
  witness?: boolean;
  /** Path to the product's own git repo (read-only). Only the Fix Guide arena uses it outside pull request runs. */
  repo?: string;
  /**
   * The Fix Guide arena: for Critical bugs, three fix proposals attack each other and the one left
   * standing becomes the Fix Guide. Off by default (about seven extra model runs per bug). Needs `repo`.
   */
  fixArena?: boolean;
  /**
   * The user crowd (`tripwire crowd`): goals simulated users chase, each with optional milestones
   * Tripwire checks against the page address or its text, so "reached" is not just a user's claim.
   *   crowd: { users: 12, goals: [{ name: "book a court and pay", start: "/", milestones: [
   *     { name: "Picked a court", url: "^/courts/" }, { name: "Checkout", url: "^/checkout" },
   *     { name: "Booked", text: "Booking confirmed" } ] }] }
   */
  crowd?: { users?: number; goals?: { name: string; start?: string; milestones?: { name: string; url?: string; text?: string }[] }[] };
}

/** Walks up from cwd until it finds tripwire.config.ts (the project root). */
export function findRoot(start = process.env.CLAUDE_PROJECT_DIR || process.cwd()): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, "tripwire.config.ts"))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error("tripwire.config.ts not found. Run `tripwire init` or cd into your project.");
    dir = up;
  }
}

export async function loadConfig(root = findRoot()): Promise<TripwireConfig> {
  const href = pathToFileURL(join(root, "tripwire.config.ts")).href;
  // A project without "type": "module" in its package.json makes Node warn about the config file
  // and tell people to edit whichever package.json it found (sometimes one in the home folder).
  // The file is meant to be ESM, so that one warning is noise. Every other warning still shows.
  const emit = process.emitWarning;
  process.emitWarning = ((w: string | Error, ...rest: any[]) => {
    const code = typeof rest[0] === "object" ? rest[0]?.code : rest[1];
    if (code === "MODULE_TYPELESS_PACKAGE_JSON" && String(w).includes(href)) return;
    return (emit as (...a: unknown[]) => void).call(process, w, ...rest);
  }) as typeof process.emitWarning;
  let mod: any;
  try { mod = await import(href); } finally { process.emitWarning = emit; }
  const cfg = (mod.default ?? mod) as TripwireConfig;
  if (!cfg?.targets?.length) throw new Error("tripwire.config.ts has no targets. Add at least one { url, env }.");
  for (const t of cfg.targets) {
    const problem = t.url.includes("*") ? wildcardProblem(t) : null;
    if (problem) throw new Error(`tripwire.config.ts targets: ${problem}`);
  }
  return cfg;
}

const origin = (u: string) => {
  const x = new URL(u);
  return `${x.protocol}//${x.host}`;
};

export interface AllowResult { allowed: boolean; target?: Target; reason: string }

/**
 * A preview target may hold one `*` in its first host label, for per-PR preview hosts such as
 * `https://*-myteam.vercel.app` or `https://deploy-preview-*--mysite.netlify.app`. The star
 * matches letters, digits and dashes inside that one label only. Scheme and port still match
 * exactly, and a pattern that would cover strangers' sites (`*.vercel.app`) is refused.
 */
export function wildcardProblem(t: Target): string | null {
  const m = t.url.match(/^(https?:)\/\/([^/:]+)(:\d+)?\/?$/i);
  if (!m) return `${t.url}: a wildcard target is just scheme://host[:port], with no path`;
  const host = m[2].toLowerCase();
  const [first, ...rest] = host.split(".");
  if (t.env !== "preview") return `${t.url}: only preview targets may use *`;
  if ((host.match(/\*/g) ?? []).length !== 1 || !first.includes("*")) return `${t.url}: use one * and only in the first part of the host name`;
  if (!/^[a-z0-9-]*\*[a-z0-9-]*$/.test(first)) return `${t.url}: the first host label may hold letters, digits, dashes and one *`;
  const fixed = first.replace("*", "").replace(/^-+|-+$/g, "").length;
  if (rest.length < 2 || (fixed < 3 && rest.length < 3)) return `${t.url}: too wide; it would allow other people's sites too. Add your project name, for example https://*-myteam.vercel.app or https://*.myapp.example.com`;
  return null;
}

function matchesTarget(t: Target, u: URL): boolean {
  if (!t.url.includes("*")) return origin(t.url) === `${u.protocol}//${u.host}`;
  if (wildcardProblem(t)) return false;
  const m = t.url.match(/^(https?:)\/\/([^/:]+)(:\d+)?/i)!;
  const defaultPort = m[1].toLowerCase() === "https:" ? "443" : "80";
  const port = (m[3] ?? "").slice(1);
  if (u.protocol !== m[1].toLowerCase() || (u.port || defaultPort) !== (port || defaultPort)) return false;
  const [first, ...rest] = m[2].toLowerCase().split(".");
  const [ufirst, ...urest] = u.hostname.split(".");
  if (rest.join(".") !== urest.join(".")) return false;
  const [pre, post] = first.split("*");
  const middle = ufirst.slice(pre.length, ufirst.length - post.length);
  return ufirst.length > pre.length + post.length && ufirst.startsWith(pre) && ufirst.endsWith(post) && /^[a-z0-9-]+$/.test(middle);
}

/** A URL is allowed only if its origin (scheme + host + port) matches a configured target. */
export function checkUrl(url: string, cfg: TripwireConfig): AllowResult {
  if (url === "about:blank") return { allowed: true, reason: "blank page" };
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { allowed: false, reason: `not a valid absolute URL: ${url}` }; }
  if (!/^https?:$/.test(parsed.protocol)) return { allowed: false, reason: `scheme ${parsed.protocol} is not allowed` };
  const target = cfg.targets.find((t) => matchesTarget(t, parsed));
  if (!target) {
    const list = cfg.targets.map((t) => (t.url.includes("*") ? t.url.replace(/\/$/, "") : origin(t.url))).join(", ");
    return { allowed: false, reason: `${parsed.protocol}//${parsed.host} is not in the allowlist (${list}). Tripwire only tests allowed targets.` };
  }
  return { allowed: true, target, reason: `allowed (${target.env})` };
}
