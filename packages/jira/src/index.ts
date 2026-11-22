// @tripwire/jira: Jira Cloud's REST API v3 on plain fetch (no SDK).
// - checks the site, the project, its issue types and priorities without writing anything
// - finds an issue again by its Tripwire label, so a second push files nothing new
// - creates issues and uploads attachments
// The API token goes only to the site's own origin and is never printed or logged.
// http is refused except on 127.0.0.1 / localhost, where the stand-in (fake.ts) runs.

export class JiraError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  /** Field errors Jira sent back, e.g. { priority: "Field 'priority' cannot be set..." } */
  readonly fields: Record<string, string>;
  constructor(status: number, method: string, path: string, detail: string, fields: Record<string, string> = {}) {
    super(`Jira ${method} ${path} answered ${status}${detail ? `: ${detail}` : ""}`);
    this.status = status; this.method = method; this.path = path; this.fields = fields;
  }
}

export interface JiraOptions {
  /** https://your-team.atlassian.net */
  site: string;
  email: string;
  token: string;
  fetch?: typeof fetch;
  /** How many times a 429 or 503 is retried (Retry-After is honoured, capped at 30 s). */
  retries?: number;
}

export interface JiraProject { id: string; key: string; name: string; issueTypes: { id: string; name: string; subtask: boolean }[] }
export interface JiraIssueRef { id: string; key: string; url: string }
export interface JiraFoundIssue extends JiraIssueRef { summary: string; status?: string; labels: string[] }
export interface JiraAttachment { id: string; filename: string; size: number; mimeType?: string }
export interface UploadFile { name: string; data: Uint8Array; type?: string }

const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/i;

/** The site's origin, checked: https only (http only on this computer, for the stand-in). */
export function siteOrigin(site: string): string {
  if (!site?.trim()) throw new Error("No Jira site. Set JIRA_SITE (like https://your-team.atlassian.net), or add it in Settings → Connections.");
  let u: URL;
  try { u = new URL(site.trim()); } catch { throw new Error(`Jira site "${site}" is not a URL. Use the address you open Jira at, like https://your-team.atlassian.net`); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL.test(u.hostname))) throw new Error(`Jira site must be https (got ${u.protocol}//${u.host}). Your API token would travel in the clear otherwise.`);
  if (u.username || u.password) throw new Error("Put the email and API token in their own settings, not in the site URL.");
  return u.origin;
}

/** A Jira label: no spaces, at most 255 characters. */
export const safeLabel = (s: string) => s.trim().replace(/\s+/g, "-").replace(/[^\w.:-]/g, "").slice(0, 255);
/** JQL string literal. */
export const jqlString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export class Jira {
  readonly site: string;
  private readonly auth: string;
  private readonly f: typeof fetch;
  private readonly retries: number;

  constructor(o: JiraOptions) {
    this.site = siteOrigin(o.site);
    if (!o.email?.trim()) throw new Error("No Jira email. Set JIRA_EMAIL, or add it in Settings → Connections.");
    if (!o.token?.trim()) throw new Error("No Jira API token. Set JIRA_API_TOKEN (create one at id.atlassian.com → Security → API tokens), or add it in Settings → Connections.");
    this.auth = `Basic ${Buffer.from(`${o.email.trim()}:${o.token.trim()}`).toString("base64")}`;
    this.f = o.fetch ?? fetch;
    this.retries = o.retries ?? 3;
  }

  browseUrl(key: string) { return `${this.site}/browse/${encodeURIComponent(key)}`; }

  private async call<T>(method: string, path: string, body?: unknown, extra: { form?: FormData; headers?: Record<string, string> } = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { authorization: this.auth, accept: "application/json", ...extra.headers };
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await this.f(`${this.site}${path}`, { method, headers, body: extra.form ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: "error" });
      if ((res.status === 429 || res.status === 503) && attempt < this.retries) {
        const wait = Math.min(30, Number(res.headers.get("retry-after")) || 2 ** attempt);
        await res.arrayBuffer().catch(() => undefined);
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      const text = await res.text();
      let data: any;
      try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
      if (!res.ok) {
        const fields: Record<string, string> = data?.errors && typeof data.errors === "object" ? data.errors : {};
        const detail = [...(Array.isArray(data?.errorMessages) ? data.errorMessages : []), ...Object.entries(fields).map(([k, v]) => `${k}: ${v}`)].join("; ")
          || (res.status === 401 ? "the email or API token was not accepted" : res.status === 403 ? "this account may not do that in this project" : text.replace(/\s+/g, " ").slice(0, 200));
        throw new JiraError(res.status, method, path, detail, fields);
      }
      return data as T;
    }
  }

  /** Who the token belongs to. Proves the site, email and token work. */
  async myself(): Promise<{ accountId: string; displayName: string }> {
    const m = await this.call<any>("GET", "/rest/api/3/myself");
    return { accountId: String(m?.accountId ?? ""), displayName: String(m?.displayName ?? "") };
  }

  async project(key: string): Promise<JiraProject> {
    const p = await this.call<any>("GET", `/rest/api/3/project/${encodeURIComponent(key)}`);
    return { id: String(p.id), key: String(p.key), name: String(p.name ?? p.key), issueTypes: (p.issueTypes ?? []).map((t: any) => ({ id: String(t.id), name: String(t.name), subtask: !!t.subtask })) };
  }

  async priorities(): Promise<{ id: string; name: string }[]> {
    try {
      const r = await this.call<any>("GET", "/rest/api/3/priority/search?maxResults=100");
      return (r?.values ?? []).map((p: any) => ({ id: String(p.id), name: String(p.name) }));
    } catch (e) {
      if (!(e instanceof JiraError) || e.status !== 404) throw e;
      const r = await this.call<any[]>("GET", "/rest/api/3/priority");
      return (r ?? []).map((p: any) => ({ id: String(p.id), name: String(p.name) }));
    }
  }

  /** Issues matching a JQL query (enhanced search, POST /rest/api/3/search/jql). */
  async search(jql: string, max = 50): Promise<JiraFoundIssue[]> {
    const out: JiraFoundIssue[] = [];
    let nextPageToken: string | undefined;
    do {
      const r = await this.call<any>("POST", "/rest/api/3/search/jql", { jql, fields: ["summary", "status", "labels"], maxResults: Math.min(100, max - out.length), ...(nextPageToken ? { nextPageToken } : {}) });
      for (const i of r?.issues ?? []) out.push({ id: String(i.id), key: String(i.key), url: this.browseUrl(String(i.key)), summary: String(i.fields?.summary ?? ""), status: i.fields?.status?.name, labels: i.fields?.labels ?? [] });
      nextPageToken = r?.isLast === false || (r?.nextPageToken && r?.isLast !== true) ? r.nextPageToken : undefined;
    } while (nextPageToken && out.length < max);
    return out;
  }

  /** Issues in a project carrying one label (how Tripwire finds a bug it filed before). */
  findByLabel(project: string, label: string) {
    return this.search(`project = ${jqlString(project)} AND labels = ${jqlString(label)} ORDER BY created ASC`, 10);
  }

  async createIssue(fields: Record<string, unknown>): Promise<JiraIssueRef> {
    const r = await this.call<any>("POST", "/rest/api/3/issue", { fields });
    return { id: String(r.id), key: String(r.key), url: this.browseUrl(String(r.key)) };
  }

  async attachments(key: string): Promise<JiraAttachment[]> {
    const r = await this.call<any>("GET", `/rest/api/3/issue/${encodeURIComponent(key)}?fields=attachment`);
    return (r?.fields?.attachment ?? []).map((a: any) => ({ id: String(a.id), filename: String(a.filename), size: Number(a.size ?? 0), mimeType: a.mimeType }));
  }

  /** Uploads files to an issue, one request per file so one bad file does not sink the rest. */
  async attach(key: string, file: UploadFile): Promise<JiraAttachment[]> {
    const form = new FormData();
    form.append("file", new Blob([file.data as BlobPart], { type: file.type ?? "application/octet-stream" }), file.name);
    const r = await this.call<any[]>("POST", `/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, undefined, { form, headers: { "x-atlassian-token": "no-check" } });
    return (r ?? []).map((a: any) => ({ id: String(a.id), filename: String(a.filename), size: Number(a.size ?? 0), mimeType: a.mimeType }));
  }
}

/** Jira settings from the environment: JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN (JIRA_URL / JIRA_BASE_URL also read). */
export function jiraFromEnv(env: NodeJS.ProcessEnv = process.env, f?: typeof fetch): Jira | null {
  const site = env.JIRA_SITE || env.JIRA_URL || env.JIRA_BASE_URL;
  if (!site && !env.JIRA_EMAIL && !env.JIRA_API_TOKEN) return null;
  return new Jira({ site: site ?? "", email: env.JIRA_EMAIL ?? "", token: env.JIRA_API_TOKEN ?? "", fetch: f });
}

export const DEFAULT_PRIORITIES: Record<string, string> = { Critical: "Highest", High: "High", Medium: "Medium", Low: "Low" };
