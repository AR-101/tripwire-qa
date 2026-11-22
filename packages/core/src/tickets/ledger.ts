// Which bugs already have a ticket, across every run of the project: tripwire-runs/tickets.json.
// Keyed by tracker and finding hash, so a later run that finds the same bug links to the issue
// filed before. The tracker is still searched too (Jira label, MCP search tool), so a lost ledger
// or a push from another machine never files a duplicate either. Nothing secret is stored here.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface TicketLink {
  system: string;
  key: string;
  url?: string;
  hash: string;
  runId: string;
  findingId: string;
  title: string;
  at: string;
  /** File names uploaded to the issue. */
  attached: string[];
  /** Run-relative paths still to upload (a push stopped between creating and attaching). */
  pending: string[];
}
export interface Ledger { version: 1; links: Record<string, TicketLink> }

/** tripwire-runs/tickets.json, next to the run folders. */
export const ledgerFile = (runDir: string) => join(dirname(runDir), "tickets.json");
export const linkKey = (system: string, hash: string) => `${system}|${hash}`;

export function readLedger(runDir: string): Ledger {
  const f = ledgerFile(runDir);
  if (!existsSync(f)) return { version: 1, links: {} };
  try {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return j?.version === 1 && j.links && typeof j.links === "object" ? j : { version: 1, links: {} };
  } catch { return { version: 1, links: {} }; }
}

/** Writes one link at once (read, change, write to a temp file, rename), so a crash keeps the rest. */
export function saveLink(runDir: string, link: TicketLink) {
  const f = ledgerFile(runDir);
  mkdirSync(dirname(f), { recursive: true });
  const l = readLedger(runDir);
  l.links[linkKey(link.system, link.hash)] = link;
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(l, null, 2));
  renameSync(tmp, f);
}

/** Tickets for these finding hashes, from any tracker. */
export function linksFor(runDir: string, hashes: string[]): Record<string, TicketLink[]> {
  const l = readLedger(runDir);
  const want = new Set(hashes);
  const out: Record<string, TicketLink[]> = {};
  for (const link of Object.values(l.links)) if (want.has(link.hash)) (out[link.hash] ??= []).push(link);
  return out;
}
