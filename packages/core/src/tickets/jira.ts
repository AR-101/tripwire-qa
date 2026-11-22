// Jira as a ticket sink: one issue per bug in the configured project, with the bug's screenshots
// and clip attached, the priority mapped from severity, and a tripwire-<hash> label that a second
// push searches for, so it never files the same bug twice.
import { DEFAULT_PRIORITIES, Jira, JiraError, safeLabel, type JiraOptions } from "@tripwire/jira";
import type { TripwireConfig } from "../config.ts";
import { ticketAdf, type TicketDoc } from "./doc.ts";
import type { TicketSink } from "./push.ts";

export interface JiraSettings {
  site: string; email: string; token: string;
  project: string; issueType: string; labels: string[];
  priorities: Record<string, string>;
  maxAttachmentMb: number;
  /** Where each value came from, for the dashboard ("settings", ".env", "tripwire.config.ts", "default"). */
  sources: Record<string, string>;
}
/** What Settings stores (the token write-only). Anything missing falls back to .env and the config. */
export type JiraOverride = Partial<Omit<JiraSettings, "sources">>;

/** Settings win over .env and tripwire.config.ts; the token is never part of a message. */
export function resolveJira(cfg: TripwireConfig, env: NodeJS.ProcessEnv = process.env, override: JiraOverride = {}): JiraSettings {
  const sources: Record<string, string> = {};
  const pick = <T>(name: string, ...options: [T | undefined, string][]): T | undefined => {
    for (const [v, src] of options) if (v !== undefined && v !== null && (typeof v !== "string" || v.trim() !== "")) { sources[name] = src; return v; }
    return undefined;
  };
  const c = cfg.jira ?? {};
  return {
    site: pick("site", [override.site, "settings"], [env.JIRA_SITE || env.JIRA_URL || env.JIRA_BASE_URL, ".env"]) ?? "",
    email: pick("email", [override.email, "settings"], [env.JIRA_EMAIL, ".env"]) ?? "",
    token: pick("token", [override.token, "settings"], [env.JIRA_API_TOKEN, ".env"]) ?? "",
    project: (pick("project", [override.project, "settings"], [c.project, "tripwire.config.ts"], [env.JIRA_PROJECT, ".env"]) ?? "").trim().toUpperCase(),
    issueType: pick("issueType", [override.issueType, "settings"], [c.issueType, "tripwire.config.ts"], ["Bug", "default"])!,
    labels: (pick("labels", [override.labels, "settings"], [c.labels, "tripwire.config.ts"], [["tripwire"], "default"]) ?? []).map(safeLabel).filter(Boolean),
    priorities: { ...DEFAULT_PRIORITIES, ...(c.priorities ?? {}), ...(override.priorities ?? {}) },
    maxAttachmentMb: pick("maxAttachmentMb", [override.maxAttachmentMb, "settings"], [c.maxAttachmentMb, "tripwire.config.ts"], [10, "default"])!,
    sources,
  };
}

export function jiraClient(s: JiraSettings, f?: typeof fetch) {
  if (!s.project) throw new Error("No Jira project. Set jira.project in tripwire.config.ts (the key, like QA), or pick one in Settings → Connections.");
  return new Jira({ site: s.site, email: s.email, token: s.token, fetch: f } satisfies JiraOptions);
}

export const jiraSystem = (j: Jira, project: string) => `jira:${new URL(j.site).host}/${project}`;
export const hashLabel = (hash: string) => `tripwire-${hash}`;

export function jiraSink(s: JiraSettings, f?: typeof fetch): TicketSink {
  const j = jiraClient(s, f);
  return {
    system: jiraSystem(j, s.project),
    label: `Jira project ${s.project} at ${new URL(j.site).host}`,
    attachments: true,
    async find(doc: TicketDoc) {
      const hit = (await j.findByLabel(s.project, hashLabel(doc.hash)))[0];
      return hit ? { key: hit.key, url: hit.url } : null;
    },
    async create(doc: TicketDoc) {
      const fields: Record<string, unknown> = {
        project: { key: s.project },
        issuetype: { name: s.issueType },
        summary: doc.title.length > 255 ? `${doc.title.slice(0, 254)}…` : doc.title,
        description: ticketAdf(doc),
        labels: [...new Set([...s.labels, hashLabel(doc.hash)])],
      };
      const priority = doc.severity ? s.priorities[doc.severity] : undefined;
      if (priority) fields.priority = { name: priority };
      try {
        return await j.createIssue(fields);
      } catch (e) {
        // Some create screens have no Priority field. File the bug anyway and say so.
        if (priority && e instanceof JiraError && e.status === 400 && e.fields.priority) {
          delete fields.priority;
          const r = await j.createIssue(fields);
          return { ...r, notes: [`priority not set: Jira said "${e.fields.priority}"`] };
        }
        if (e instanceof JiraError && e.status === 400 && e.fields.issuetype) throw new Error(`Jira has no issue type "${s.issueType}" in ${s.project}. Run \`tripwire jira check\` to see the types, then set jira.issueType.`);
        throw e;
      }
    },
    async attachedNames(key) { return (await j.attachments(key)).map((a) => a.filename); },
    async attach(key, file, data) { await j.attach(key, { name: file.name, data, type: file.type }); },
  };
}

export interface JiraCheck {
  ok: boolean;
  site: string;
  account?: string;
  project?: { key: string; name: string; issueTypes: string[] };
  issueType: string;
  priorities: { severity: string; priority: string; exists: boolean }[];
  problems: string[];
  sources: Record<string, string>;
}

/** Reads only: who the token belongs to, the project, its issue types and the priorities. */
export async function checkJira(s: JiraSettings, f?: typeof fetch): Promise<JiraCheck> {
  const out: JiraCheck = { ok: false, site: s.site, issueType: s.issueType, priorities: [], problems: [], sources: s.sources };
  const missing = [
    !s.site && "JIRA_SITE (your site, like https://team.atlassian.net)",
    !s.email && "JIRA_EMAIL (the account the token belongs to)",
    !s.token && "JIRA_API_TOKEN (from id.atlassian.com, Security, API tokens)",
  ].filter(Boolean);
  if (missing.length) out.problems.push(`Not set: ${missing.join("; ")}. Put them in .env, or fill in Settings → Connections.`);
  if (!s.project) out.problems.push("No Jira project. Set jira.project in tripwire.config.ts (the key, like QA), or pick one in Settings → Connections.");
  if (out.problems.length) return out;
  let j: Jira;
  try { j = jiraClient(s, f); out.site = j.site; } catch (e) { out.problems.push((e as Error).message); return out; }
  try { out.account = (await j.myself()).displayName || "(no display name)"; } catch (e) { out.problems.push((e as Error).message); return out; }
  try {
    const p = await j.project(s.project);
    out.project = { key: p.key, name: p.name, issueTypes: p.issueTypes.filter((t) => !t.subtask).map((t) => t.name) };
    if (!out.project.issueTypes.includes(s.issueType)) out.problems.push(`Project ${p.key} has no issue type "${s.issueType}". It has: ${out.project.issueTypes.join(", ")}. Set jira.issueType.`);
  } catch (e) { out.problems.push((e as Error).message); }
  try {
    const names = new Set((await j.priorities()).map((p) => p.name));
    out.priorities = Object.entries(s.priorities).map(([severity, priority]) => ({ severity, priority, exists: names.has(priority) }));
    const missing = out.priorities.filter((p) => !p.exists);
    if (missing.length) out.problems.push(`Jira has no priority named ${missing.map((m) => `"${m.priority}"`).join(", ")}. Map those severities in jira.priorities (Jira has: ${[...names].join(", ")}).`);
  } catch (e) { out.problems.push(`priorities: ${(e as Error).message}`); }
  out.ok = out.problems.length === 0;
  return out;
}
