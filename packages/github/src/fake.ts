// A stand-in for the GitHub REST API on localhost, for tests and the PR lab.
// It keeps pull requests, comments, check runs, deployments and statuses in memory and logs
// every request (never the token). Point Tripwire at it with GITHUB_API_URL.
import { appendFileSync } from "node:fs";
import { createServer, type Server } from "node:http";

export interface FakeRequest { at: string; method: string; path: string; body?: unknown; authorized: boolean }
export interface FakeState {
  pulls: Record<string, any>;
  comments: { id: number; issue: number; body: string; user: { login: string; type: string }; html_url: string; created_at: string; updated_at: string }[];
  checkRuns: { id: number; name: string; head_sha: string; status: string; conclusion?: string; output?: any; details_url?: string; started_at?: string; completed_at?: string }[];
  deployments: { id: number; sha: string; environment: string; created_at: string }[];
  deploymentStatuses: Record<number, { state: string; environment_url?: string; target_url?: string }[]>;
  statuses: Record<string, { state: string; context: string; target_url?: string }[]>;
}
export interface FakeGitHub { url: string; port: number; state: FakeState; requests: FakeRequest[]; close: () => Promise<void> }

export function startFakeGitHub(o: { port?: number; token?: string; logFile?: string; seed?: Partial<FakeState>; botLogin?: string } = {}): Promise<FakeGitHub> {
  const state: FakeState = { pulls: {}, comments: [], checkRuns: [], deployments: [], deploymentStatuses: {}, statuses: {}, ...o.seed };
  const requests: FakeRequest[] = [];
  let nextId = 1000;
  const now = () => new Date().toISOString();
  const bot = { login: o.botLogin ?? "github-actions[bot]", type: "Bot" };

  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://fake");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: any;
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined; } catch { body = "(not JSON)"; }
    const auth = String(req.headers.authorization ?? "");
    const authorized = o.token ? auth === `Bearer ${o.token}` : /^Bearer \S+/.test(auth);
    const entry: FakeRequest = { at: now(), method: req.method ?? "GET", path: u.pathname + (u.search ? u.search : ""), body, authorized };
    if (!u.pathname.startsWith("/__")) {
      requests.push(entry);
      if (o.logFile) appendFileSync(o.logFile, JSON.stringify(entry) + "\n");
    }
    const send = (status: number, data?: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(data === undefined ? "" : JSON.stringify(data)); };
    const page = <T>(items: T[]) => { const per = Number(u.searchParams.get("per_page") ?? 30), p = Number(u.searchParams.get("page") ?? 1); return items.slice((p - 1) * per, p * per); };

    if (u.pathname === "/__state") return send(200, state);
    if (u.pathname === "/__requests") return send(200, requests);
    if (!authorized) return send(401, { message: "Bad credentials" });

    const m = u.pathname.match(/^\/repos\/([\w.-]+)\/([\w.-]+)(\/.*)$/);
    if (!m) return send(404, { message: "Not Found" });
    const [, owner, name, rest] = m;
    const repoUrl = `https://github.com/${owner}/${name}`;
    let r: RegExpMatchArray | null;

    if ((r = rest.match(/^\/pulls\/(\d+)$/)) && req.method === "GET") {
      const p = state.pulls[r[1]];
      return p ? send(200, p) : send(404, { message: "Not Found" });
    }
    if ((r = rest.match(/^\/issues\/(\d+)\/comments$/))) {
      const issue = Number(r[1]);
      if (req.method === "GET") return send(200, page(state.comments.filter((c) => c.issue === issue)));
      if (req.method === "POST") {
        if (typeof body?.body !== "string") return send(422, { message: "body is required" });
        const id = nextId++;
        const c = { id, issue, body: body.body, user: bot, html_url: `${repoUrl}/pull/${issue}#issuecomment-${id}`, created_at: now(), updated_at: now() };
        state.comments.push(c);
        return send(201, c);
      }
    }
    if ((r = rest.match(/^\/issues\/comments\/(\d+)$/)) && req.method === "PATCH") {
      const c = state.comments.find((x) => x.id === Number(r![1]));
      if (!c) return send(404, { message: "Not Found" });
      c.body = body?.body ?? c.body; c.updated_at = now();
      return send(200, c);
    }
    if (rest === "/check-runs" && req.method === "POST") {
      if (!body?.name || !body?.head_sha) return send(422, { message: "name and head_sha are required" });
      const c = { id: nextId++, ...body };
      state.checkRuns.push(c);
      return send(201, c);
    }
    if ((r = rest.match(/^\/check-runs\/(\d+)$/)) && req.method === "PATCH") {
      const c = state.checkRuns.find((x) => x.id === Number(r![1]));
      if (!c) return send(404, { message: "Not Found" });
      Object.assign(c, body);
      return send(200, c);
    }
    if (rest === "/deployments" && req.method === "GET") {
      const sha = u.searchParams.get("sha");
      return send(200, page(state.deployments.filter((d) => !sha || d.sha === sha)));
    }
    if ((r = rest.match(/^\/deployments\/(\d+)\/statuses$/)) && req.method === "GET") return send(200, page(state.deploymentStatuses[Number(r[1])] ?? []));
    if ((r = rest.match(/^\/commits\/([\w.-]+)\/statuses$/)) && req.method === "GET") return send(200, page(state.statuses[r[1]] ?? []));
    return send(404, { message: "Not Found" });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port ?? 0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({ url: `http://127.0.0.1:${port}`, port, state, requests, close: () => new Promise((d) => server.close(() => d())) });
    });
  });
}
