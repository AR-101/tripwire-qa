// A stand-in for Jira Cloud's REST API v3 on localhost, for tests and the Jira lab.
// It keeps projects, priorities, issues, labels and attachments in memory, understands the
// small JQL subset Tripwire sends, and logs every request without the Authorization header.
// Point Tripwire at it with JIRA_SITE=http://127.0.0.1:<port>.
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer, type Server } from "node:http";

export interface FakeJiraAttachment { id: string; filename: string; size: number; mimeType: string; sha256: string; created: string }
export interface FakeJiraIssue {
  id: string; key: string; created: string;
  fields: { project: string; issuetype: string; summary: string; description: unknown; labels: string[]; priority?: string; status: string; attachment: FakeJiraAttachment[] };
}
export interface FakeJiraState {
  projects: { id: string; key: string; name: string; issueTypes: { id: string; name: string; subtask: boolean }[] }[];
  priorities: { id: string; name: string }[];
  issues: FakeJiraIssue[];
}
export interface FakeJiraRequest { at: string; method: string; path: string; body?: unknown; authorized: boolean; status?: number }
export interface FakeJira { url: string; port: number; state: FakeJiraState; requests: FakeJiraRequest[]; close: () => Promise<void>; options: FakeJiraOptions }
export interface FakeJiraOptions {
  port?: number;
  email?: string;
  token?: string;
  logFile?: string;
  seed?: Partial<FakeJiraState>;
  /** Answer 400 to the priority field, like a project whose create screen has no Priority. */
  refusePriority?: boolean;
  /** Fail this many attachment uploads with 500 before accepting again (resume tests). */
  failAttachments?: number;
}

const ISSUE = /^\/rest\/api\/3\/issue\/([A-Z][A-Z0-9_]*-\d+)$/;
const ATTACH = /^\/rest\/api\/3\/issue\/([A-Z][A-Z0-9_]*-\d+)\/attachments$/;

export function defaultJiraState(): FakeJiraState {
  return {
    projects: [{ id: "10000", key: "QA", name: "Tripwire lab", issueTypes: [{ id: "10001", name: "Bug", subtask: false }, { id: "10002", name: "Task", subtask: false }, { id: "10003", name: "Sub-task", subtask: true }] }],
    priorities: ["Highest", "High", "Medium", "Low", "Lowest"].map((name, i) => ({ id: String(i + 1), name })),
    issues: [],
  };
}

/** Parses `project = "QA" AND labels = "x" ORDER BY created ASC`. Anything else is a 400, like Jira. */
function matcher(jql: string): ((i: FakeJiraIssue) => boolean) | string {
  const where = jql.replace(/\s+ORDER\s+BY\s+.*$/i, "").trim();
  if (!where) return () => true;
  const tests: ((i: FakeJiraIssue) => boolean)[] = [];
  for (const clause of where.split(/\s+AND\s+/i)) {
    const m = /^(project|labels|summary|key)\s*(=|~)\s*"((?:[^"\\]|\\.)*)"$/i.exec(clause.trim());
    if (!m) return `The stand-in Jira does not understand the JQL clause: ${clause}`;
    const [, field, op, raw] = m;
    const v = raw.replace(/\\(.)/g, "$1");
    const f = field.toLowerCase();
    if (f === "project") tests.push((i) => i.fields.project.toLowerCase() === v.toLowerCase());
    else if (f === "labels") tests.push((i) => i.fields.labels.includes(v));
    else if (f === "key") tests.push((i) => i.key === v);
    else tests.push((i) => (op === "~" ? i.fields.summary.toLowerCase().includes(v.toLowerCase()) : i.fields.summary === v));
  }
  return (i) => tests.every((t) => t(i));
}

const isAdf = (d: any) => d && d.type === "doc" && d.version === 1 && Array.isArray(d.content);

export function startFakeJira(o: FakeJiraOptions = {}): Promise<FakeJira> {
  const state: FakeJiraState = { ...defaultJiraState(), ...o.seed };
  const requests: FakeJiraRequest[] = [];
  let nextId = 10100;
  const counters: Record<string, number> = {};
  const now = () => new Date().toISOString();
  const expected = o.email && o.token ? `Basic ${Buffer.from(`${o.email}:${o.token}`).toString("base64")}` : undefined;

  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://fake");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const ctype = String(req.headers["content-type"] ?? "");
    let body: any;
    if (/multipart\/form-data/i.test(ctype)) body = { multipart: true, bytes: raw.length };
    else { try { body = raw.length ? JSON.parse(raw.toString("utf8")) : undefined; } catch { body = "(not JSON)"; } }
    const auth = String(req.headers.authorization ?? "");
    const authorized = expected ? auth === expected : /^Basic \S+/.test(auth);
    const entry: FakeJiraRequest = { at: now(), method: req.method ?? "GET", path: u.pathname + u.search, body, authorized };
    const internal = u.pathname.startsWith("/__");
    if (!internal) requests.push(entry);
    const send = (status: number, data?: unknown) => {
      entry.status = status;
      if (!internal && o.logFile) appendFileSync(o.logFile, JSON.stringify(entry) + "\n");
      res.writeHead(status, { "content-type": "application/json" });
      res.end(data === undefined ? "" : JSON.stringify(data));
    };
    const fail = (status: number, messages: string[], errors: Record<string, string> = {}) => send(status, { errorMessages: messages, errors });

    if (u.pathname === "/__state") return send(200, { state, requests });
    if (u.pathname === "/__reset" && req.method === "POST") { state.issues = []; requests.length = 0; return send(200, { ok: true }); }
    if (!authorized) return fail(401, ["Client must be authenticated to access this resource."]);

    const path = u.pathname;
    const m = req.method;
    if (m === "GET" && path === "/rest/api/3/myself") return send(200, { accountId: "lab-account", displayName: "Tripwire lab", active: true });
    if (m === "GET" && path.startsWith("/rest/api/3/project/")) {
      const key = decodeURIComponent(path.slice("/rest/api/3/project/".length));
      const p = state.projects.find((x) => x.key === key || x.id === key);
      return p ? send(200, p) : fail(404, [`No project could be found with key '${key}'.`]);
    }
    if (m === "GET" && path === "/rest/api/3/priority/search") return send(200, { values: state.priorities, isLast: true, total: state.priorities.length });
    if (m === "GET" && path === "/rest/api/3/priority") return send(200, state.priorities);
    if (m === "POST" && path === "/rest/api/3/search/jql") {
      if (typeof body?.jql !== "string") return fail(400, ["The jql field is required."]);
      const test = matcher(body.jql);
      if (typeof test === "string") return fail(400, [test]);
      const max = Math.max(1, Math.min(100, Number(body.maxResults ?? 50)));
      const start = Number(body.nextPageToken ?? 0) || 0;
      const hits = state.issues.filter(test);
      const page = hits.slice(start, start + max);
      const last = start + max >= hits.length;
      return send(200, { issues: page.map((i) => ({ id: i.id, key: i.key, fields: { summary: i.fields.summary, labels: i.fields.labels, status: { name: i.fields.status } } })), isLast: last, ...(last ? {} : { nextPageToken: String(start + max) }) });
    }
    if (m === "POST" && path === "/rest/api/3/issue") {
      const f = body?.fields ?? {};
      const errors: Record<string, string> = {};
      const project = state.projects.find((p) => p.key === f.project?.key || p.id === f.project?.id);
      if (!project) errors.project = "valid project is required";
      const type = project?.issueTypes.find((t) => t.name === f.issuetype?.name || t.id === f.issuetype?.id);
      if (project && !type) errors.issuetype = "The issue type selected is invalid.";
      if (typeof f.summary !== "string" || !f.summary.trim()) errors.summary = "You must specify a summary of the issue.";
      else if (f.summary.length > 255) errors.summary = "Summary must be less than 255 characters.";
      if (f.description !== undefined && !isAdf(f.description)) errors.description = "Operation value must be an Atlassian Document (see the Atlassian Document Format).";
      if (f.labels !== undefined && (!Array.isArray(f.labels) || f.labels.some((l: unknown) => typeof l !== "string" || /\s/.test(l)))) errors.labels = "The label must not contain spaces.";
      if (f.priority !== undefined) {
        if (o.refusePriority) errors.priority = "Field 'priority' cannot be set. It is not on the appropriate screen, or unknown.";
        else if (!state.priorities.some((p) => p.name === f.priority?.name || p.id === f.priority?.id)) errors.priority = `The priority selected is invalid.`;
      }
      if (Object.keys(errors).length) return fail(400, [], errors);
      counters[project!.key] = (counters[project!.key] ?? state.issues.filter((i) => i.fields.project === project!.key).length) + 1;
      const issue: FakeJiraIssue = {
        id: String(nextId++), key: `${project!.key}-${counters[project!.key]}`, created: now(),
        fields: { project: project!.key, issuetype: type!.name, summary: f.summary, description: f.description, labels: f.labels ?? [], priority: f.priority?.name ?? f.priority?.id, status: "To Do", attachment: [] },
      };
      state.issues.push(issue);
      return send(201, { id: issue.id, key: issue.key, self: `${u.origin}/rest/api/3/issue/${issue.id}` });
    }
    const im = ISSUE.exec(path);
    if (m === "GET" && im) {
      const i = state.issues.find((x) => x.key === im[1]);
      return i ? send(200, { id: i.id, key: i.key, fields: i.fields }) : fail(404, ["Issue does not exist or you do not have permission to see it."]);
    }
    const am = ATTACH.exec(path);
    if (m === "POST" && am) {
      if (String(req.headers["x-atlassian-token"] ?? "") !== "no-check") return fail(403, ["XSRF check failed"]);
      const i = state.issues.find((x) => x.key === am[1]);
      if (!i) return fail(404, ["Issue does not exist or you do not have permission to see it."]);
      if (o.failAttachments && o.failAttachments > 0) { o.failAttachments--; return fail(500, ["The stand-in was told to fail this upload."]); }
      let form: FormData;
      try { form = await new Request("http://fake/upload", { method: "POST", headers: { "content-type": ctype }, body: raw }).formData(); } catch { return fail(400, ["Could not read the multipart body."]); }
      const out: FakeJiraAttachment[] = [];
      for (const v of form.getAll("file")) {
        if (typeof v === "string") continue;
        const data = Buffer.from(await v.arrayBuffer());
        const a: FakeJiraAttachment = { id: String(nextId++), filename: v.name, size: data.length, mimeType: v.type || "application/octet-stream", sha256: createHash("sha256").update(data).digest("hex"), created: now() };
        i.fields.attachment.push(a);
        out.push(a);
      }
      if (!out.length) return fail(400, ["No file part named 'file' in the upload."]);
      return send(200, out);
    }
    return fail(404, [`The stand-in Jira has no ${m} ${path}.`]);
  });

  return new Promise((resolve) => {
    server.listen(o.port ?? 0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({ url: `http://127.0.0.1:${port}`, port, state, requests, options: o, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
