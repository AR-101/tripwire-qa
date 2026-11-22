// @tripwire/github: the GitHub side of PR runs, on plain fetch (no SDK).
// - one PR comment, found again by its hidden marker and updated in place
// - a check run: in progress at the start, completed with the verdict at the end
// - preview deployment URLs (deployments API, commit statuses, bot comments)
// - the pull_request event a workflow runs on
// GITHUB_API_URL points it at GitHub Enterprise, or at a local stand-in for tests.
// The token is sent only to that API and never printed.
import { readFileSync } from "node:fs";

export const COMMENT_MARKER = "<!-- tripwire-qa -->";

export class GitHubError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  constructor(status: number, method: string, path: string, detail: string) {
    super(`GitHub ${method} ${path} answered ${status}${detail ? `: ${detail}` : ""}`);
    this.status = status; this.method = method; this.path = path;
  }
}

export interface GitHubOptions {
  token: string;
  /** owner/name */
  repository: string;
  apiUrl?: string;
  fetch?: typeof fetch;
  userAgent?: string;
}

export interface PullRequest {
  number: number; title: string; body: string; url: string; author: string;
  base: string; baseSha: string; head: string; headSha: string;
  /** owner/name of the head branch's repository (differs from the base for forks). */
  headRepository: string; fork: boolean;
}

export type Provider = "github" | "vercel" | "netlify" | "render";
const BOT: Record<Provider, RegExp> = {
  github: /^$/,
  vercel: /^vercel(\[bot\])?$/i,
  netlify: /^netlify(\[bot\])?$/i,
  render: /^render(\[bot\])?$/i,
};
const HOST: Record<Provider, RegExp> = {
  github: /^https?:\/\//,
  vercel: /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app\/?$/i,
  netlify: /^https:\/\/[a-z0-9-]+(--[a-z0-9-]+)?\.netlify\.app\/?$/i,
  render: /^https:\/\/[a-z0-9-]+\.onrender\.com\/?$/i,
};

export class GitHub {
  readonly api: string;
  readonly repository: string;
  private readonly token: string;
  private readonly f: typeof fetch;
  private readonly ua: string;

  constructor(o: GitHubOptions) {
    if (!o.token) throw new Error("No GitHub token. In a workflow pass github-token (it defaults to ${{ github.token }}); locally set GITHUB_TOKEN.");
    if (!/^[\w.-]+\/[\w.-]+$/.test(o.repository)) throw new Error(`"${o.repository}" is not owner/name`);
    this.api = (o.apiUrl ?? process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
    this.repository = o.repository;
    this.token = o.token;
    this.f = o.fetch ?? fetch;
    this.ua = o.userAgent ?? "tripwire-qa";
  }

  private get repo() { return `/repos/${this.repository}`; }

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.f(`${this.api}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${this.token}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": this.ua,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await r.text();
    if (!r.ok) {
      let detail = text.slice(0, 200);
      try { detail = JSON.parse(text).message ?? detail; } catch {}
      if (r.status === 403 && /resource not accessible/i.test(detail)) detail += ". Give the workflow permissions pull-requests: write and checks: write";
      throw new GitHubError(r.status, method, path.split("?")[0], detail);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Every page of a list endpoint (up to `max` items). */
  async list<T = any>(path: string, max = 500): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; out.length < max; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const items = await this.request<T[]>("GET", `${path}${sep}per_page=100&page=${page}`);
      if (!Array.isArray(items) || !items.length) break;
      out.push(...items);
      if (items.length < 100) break;
    }
    return out.slice(0, max);
  }

  async pull(number: number): Promise<PullRequest> {
    const p = await this.request("GET", `${this.repo}/pulls/${number}`);
    return {
      number: p.number, title: p.title ?? "", body: p.body ?? "", url: p.html_url ?? "", author: p.user?.login ?? "",
      base: p.base?.ref, baseSha: p.base?.sha, head: p.head?.ref, headSha: p.head?.sha,
      headRepository: p.head?.repo?.full_name ?? this.repository, fork: !!p.head?.repo && p.head.repo.full_name !== p.base?.repo?.full_name,
    };
  }

  /** Creates the Tripwire comment, or updates the one already there (never a second copy). */
  async upsertComment(number: number, body: string): Promise<{ id: number; url: string; action: "created" | "updated" }> {
    if (!body.includes(COMMENT_MARKER)) body = `${COMMENT_MARKER}\n${body}`;
    const comments = await this.list<any>(`${this.repo}/issues/${number}/comments`);
    const mine = comments.filter((c) => typeof c.body === "string" && c.body.includes(COMMENT_MARKER));
    const existing = mine.at(-1);
    if (existing) {
      const c = await this.request("PATCH", `${this.repo}/issues/comments/${existing.id}`, { body });
      return { id: c.id, url: c.html_url ?? "", action: "updated" };
    }
    const c = await this.request("POST", `${this.repo}/issues/${number}/comments`, { body });
    return { id: c.id, url: c.html_url ?? "", action: "created" };
  }

  async startCheck(sha: string, opts: { name?: string; detailsUrl?: string; title?: string } = {}): Promise<number> {
    const c = await this.request("POST", `${this.repo}/check-runs`, {
      name: opts.name ?? "Tripwire QA", head_sha: sha, status: "in_progress", started_at: new Date().toISOString(),
      ...(opts.detailsUrl ? { details_url: opts.detailsUrl } : {}),
      output: { title: opts.title ?? "Testing this change", summary: "Tripwire QA is testing the build. The verdict lands here when the run ends." },
    });
    return c.id;
  }

  async completeCheck(id: number, o: { conclusion: "success" | "failure" | "neutral" | "cancelled"; title: string; summary: string; text?: string; detailsUrl?: string }) {
    return this.request("PATCH", `${this.repo}/check-runs/${id}`, {
      status: "completed", conclusion: o.conclusion, completed_at: new Date().toISOString(),
      ...(o.detailsUrl ? { details_url: o.detailsUrl } : {}),
      output: { title: o.title.slice(0, 250), summary: o.summary.slice(0, 65_000), ...(o.text ? { text: o.text.slice(0, 65_000) } : {}) },
    });
  }

  /** A successful deployment's URL for this commit (Vercel and most hosts report deployments). */
  async deploymentUrl(sha: string): Promise<string | null> {
    const deps = await this.request<any[]>("GET", `${this.repo}/deployments?sha=${encodeURIComponent(sha)}&per_page=30`);
    for (const d of [...(deps ?? [])].sort((a, b) => Date.parse(b.created_at ?? 0) - Date.parse(a.created_at ?? 0))) {
      const statuses = await this.request<any[]>("GET", `${this.repo}/deployments/${d.id}/statuses?per_page=30`);
      const ok = (statuses ?? []).find((s) => s.state === "success" && (s.environment_url || s.target_url));
      if (ok) return ok.environment_url || ok.target_url;
    }
    return null;
  }

  /** Netlify reports deploy previews as commit statuses. */
  async statusUrl(sha: string, context: RegExp): Promise<string | null> {
    const st = await this.request<any[]>("GET", `${this.repo}/commits/${encodeURIComponent(sha)}/statuses?per_page=100`);
    const ok = (st ?? []).find((s) => s.state === "success" && context.test(s.context ?? "") && s.target_url);
    return ok?.target_url ?? null;
  }

  /** The newest preview link a host's bot posted on the PR. */
  async botCommentUrl(number: number, provider: Provider): Promise<string | null> {
    const comments = await this.list<any>(`${this.repo}/issues/${number}/comments`);
    for (const c of comments.reverse()) {
      if (c.user?.type !== "Bot" || !BOT[provider].test(c.user?.login ?? "")) continue;
      for (const m of String(c.body ?? "").matchAll(/https:\/\/[^\s)<>"'\]]+/g)) {
        const url = m[0].replace(/[.,]+$/, "");
        try { if (HOST[provider].test(new URL(url).origin + "/")) return new URL(url).origin; } catch {}
      }
    }
    return null;
  }

  /** Finds a preview URL by the configured provider's usual route; null until it is live. */
  async findPreview(provider: string, sha: string, number?: number): Promise<string | null> {
    const p = provider.toLowerCase() as Provider;
    if (p === "netlify") return (await this.statusUrl(sha, /netlify/i)) ?? (number ? await this.botCommentUrl(number, "netlify") : null);
    if (p === "vercel") return (await this.deploymentUrl(sha)) ?? (number ? await this.botCommentUrl(number, "vercel") : null);
    if (p === "render") return (number ? await this.botCommentUrl(number, "render") : null) ?? (await this.deploymentUrl(sha));
    return this.deploymentUrl(sha);
  }
}

// ---------- the workflow side ----------

export interface PullEvent extends PullRequest { repository: string; action: string }

/** Reads the pull_request event a workflow runs on (GITHUB_EVENT_PATH). */
export function readPullEvent(path = process.env.GITHUB_EVENT_PATH, env = process.env): PullEvent {
  if (!path) throw new Error("GITHUB_EVENT_PATH is not set. --ci only works inside a GitHub Actions workflow.");
  const ev = JSON.parse(readFileSync(path, "utf8"));
  const p = ev.pull_request;
  if (!p) throw new Error(`This workflow ran on "${env.GITHUB_EVENT_NAME ?? "an event"}" without a pull request. Run Tripwire on pull_request.`);
  const repository = ev.repository?.full_name ?? env.GITHUB_REPOSITORY ?? "";
  return {
    action: ev.action ?? "", repository,
    number: p.number, title: p.title ?? "", body: p.body ?? "", url: p.html_url ?? "", author: p.user?.login ?? "",
    base: p.base?.ref, baseSha: p.base?.sha, head: p.head?.ref, headSha: p.head?.sha,
    headRepository: p.head?.repo?.full_name ?? repository, fork: !!p.head?.repo && p.head.repo.full_name !== repository,
  };
}

/** The workflow run's page, where the report artifact is listed. */
export function workflowRunUrl(env = process.env): string | undefined {
  if (!env.GITHUB_RUN_ID || !env.GITHUB_REPOSITORY) return undefined;
  return `${(env.GITHUB_SERVER_URL ?? "https://github.com").replace(/\/+$/, "")}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}

/** owner/name from a remote URL (https or ssh), for local runs that post. */
export function repositoryFromRemote(remote: string): string | null {
  const m = remote.trim().match(/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/i) ?? remote.trim().match(/^[a-z]+:\/\/[^/]+\/([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}` : null;
}

export { startFakeGitHub, type FakeGitHub, type FakeRequest } from "./fake.ts";
