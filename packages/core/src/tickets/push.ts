// Ticket push, the same for Jira and MCP trackers. Per confirmed bug:
//   1. already in the ledger      → nothing new (finishes uploads a stopped push left behind)
//   2. already on the tracker     → link it in the ledger, nothing new
//   3. otherwise                  → create, write the ledger straight away, then attach the files
// So a second push files nothing new, and a crash between creating and attaching never makes a
// second issue: the next push only finishes the attachments.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { collectBugs, type Feedback } from "../bugfile.ts";
import { readLedger, linkKey, saveLink, type TicketLink } from "./ledger.ts";
import { ticketDoc, type TicketDoc, type TicketFile } from "./doc.ts";

export interface TicketRef { key: string; url?: string }
export interface TicketSink {
  /** Ledger id of the tracker, e.g. "jira:team.atlassian.net/QA" or "mcp:linear". */
  system: string;
  /** For people: "Jira project QA at team.atlassian.net". */
  label: string;
  /** Can this tracker take file uploads? */
  attachments: boolean;
  /** Finds a ticket filed before for this bug (by its Tripwire ID), or null. */
  find(doc: TicketDoc): Promise<TicketRef | null>;
  create(doc: TicketDoc): Promise<TicketRef & { notes?: string[] }>;
  /** Names already on the issue, so a resumed push never uploads a file twice. */
  attachedNames?(key: string): Promise<string[]>;
  attach?(key: string, file: TicketFile, data: Uint8Array): Promise<void>;
}

export type PushAction = "created" | "linked" | "exists" | "would-create" | "failed";
export interface PushItem {
  findingId: string; title: string; severity?: string; hash: string;
  action: PushAction; key?: string; url?: string;
  attached: string[]; skippedFiles: { path: string; reason: string }[];
  notes: string[]; error?: string;
}
export interface PushResult {
  system: string; label: string; runId: string; dryRun: boolean;
  items: PushItem[]; created: number; linked: number; existing: number; failed: number;
}
export interface PushOptions {
  dryRun?: boolean;
  /** PR runs: leave out bugs the Reviewer reproduced on the base branch. */
  onlyNew?: boolean;
  /** Only these finding ids. */
  findings?: string[];
  traces?: boolean;
  maxAttachmentMb?: number;
  feedback?: Feedback;
  onProgress?: (item: PushItem, done: number, total: number) => void;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The confirmed bugs a push would cover, most severe first. */
export function pushableBugs(dir: string, o: Pick<PushOptions, "onlyNew" | "findings" | "feedback"> = {}) {
  return collectBugs(dir, { feedback: o.feedback })
    .filter((b) => b.status !== "Not a bug")
    .filter((b) => !o.onlyNew || b.finding.onBase !== "reproduces")
    .filter((b) => !o.findings?.length || o.findings.includes(b.finding.id));
}

export async function pushTickets(dir: string, sink: TicketSink, o: PushOptions = {}): Promise<PushResult> {
  const runId = basename(dir);
  const bugs = pushableBugs(dir, o);
  if (o.findings?.length) {
    const known = new Set(bugs.map((b) => b.finding.id));
    const missing = o.findings.filter((f) => !known.has(f));
    if (missing.length) throw new Error(`Not a confirmed bug in this run: ${missing.join(", ")}. Only confirmed bugs (not duplicates, not marked "Not a bug") become tickets.`);
  }
  const items: PushItem[] = [];
  const maxBytes = (o.maxAttachmentMb ?? 10) * 1024 * 1024;
  for (const b of bugs) {
    const doc = ticketDoc(b, dir, runId, { traces: o.traces, maxBytes });
    const item: PushItem = { findingId: doc.findingId, title: doc.title, severity: doc.severity, hash: doc.hash, action: "failed", attached: [], skippedFiles: [...doc.skippedFiles], notes: [] };
    try {
      const known: TicketLink | undefined = readLedger(dir).links[linkKey(sink.system, doc.hash)];
      let link = known;
      if (link) {
        item.action = "exists";
      } else {
        const found = await sink.find(doc);
        if (found) {
          item.action = "linked";
          link = { system: sink.system, key: found.key, url: found.url, hash: doc.hash, runId, findingId: doc.findingId, title: doc.title, at: new Date().toISOString(), attached: [], pending: sink.attachments ? doc.files.map((f) => f.path) : [] };
          if (!o.dryRun) saveLink(dir, link);
        } else if (o.dryRun) {
          item.action = "would-create";
        } else {
          const made = await sink.create(doc);
          item.action = "created";
          item.notes.push(...(made.notes ?? []));
          link = { system: sink.system, key: made.key, url: made.url, hash: doc.hash, runId, findingId: doc.findingId, title: doc.title, at: new Date().toISOString(), attached: [], pending: sink.attachments ? doc.files.map((f) => f.path) : [] };
          saveLink(dir, link);
        }
      }
      if (link) {
        item.key = link.key; item.url = link.url;
        // Uploads: what this push owes (new issue, or a linked one), skipping names already on it.
        if (!o.dryRun && sink.attachments && sink.attach && link.pending.length) {
          const onIssue = new Set(await sink.attachedNames?.(link.key) ?? link.attached);
          const files = doc.files.filter((f) => link!.pending.includes(f.path));
          for (const f of files) {
            if (onIssue.has(f.name)) { link.pending = link.pending.filter((p) => p !== f.path); link.attached = [...new Set([...link.attached, f.name])]; continue; }
            try {
              await sink.attach(link.key, f, readFileSync(join(dir, f.path)));
              link.attached = [...new Set([...link.attached, f.name])];
              link.pending = link.pending.filter((p) => p !== f.path);
              item.attached.push(f.name);
            } catch (e) {
              item.skippedFiles.push({ path: f.path, reason: `upload failed: ${msg(e).slice(0, 200)}` });
            }
            saveLink(dir, link);
          }
          if (link.pending.length) item.notes.push(`${link.pending.length} file(s) still to upload; push again to finish.`);
        }
      } else if (o.dryRun && sink.attachments && doc.files.length) {
        item.notes.push(`would attach ${doc.files.map((f) => f.name).join(", ")}`);
      }
    } catch (e) {
      item.action = "failed";
      item.error = msg(e);
    }
    items.push(item);
    o.onProgress?.(item, items.length, bugs.length);
  }
  const count = (a: PushAction) => items.filter((i) => i.action === a).length;
  return { system: sink.system, label: sink.label, runId, dryRun: !!o.dryRun, items, created: count("created"), linked: count("linked"), existing: count("exists"), failed: count("failed") };
}
