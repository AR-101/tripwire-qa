// Read-only git for branch and PR runs: what changed, the file list and file contents at a ref.
// Every call is execFile with an argument list (never a shell). Refs and paths are checked
// before they reach git, and secrets (.env files, keys) are never read or shown.
import { execFile } from "node:child_process";
import { z } from "zod";
import { defineTool, type Tool } from "../tools/registry.ts";

export type ChangeType = "added" | "modified" | "deleted" | "renamed" | "copied" | "type";
export interface ChangedFile { path: string; oldPath?: string; status: ChangeType; additions: number; deletions: number; binary: boolean }

const MAX_BUFFER = 64 * 1024 * 1024;

export class GitError extends Error {}

/** Runs git in `repo` and returns stdout. Never through a shell. */
export function git(repo: string, args: string[], opts: { allowFail?: boolean; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", ["-c", "core.quotepath=false", "-c", "color.ui=never", ...args], { cwd: repo, maxBuffer: MAX_BUFFER, timeout: opts.timeoutMs ?? 60_000, windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      if (err && !opts.allowFail) return reject(new GitError(`git ${args.slice(0, 3).join(" ")} failed: ${(stderr || err.message).trim().split("\n").slice(-3).join(" ")}`));
      resolve(stdout);
    });
  });
}

/** A ref a person or the GitHub event gave: branch, tag, sha, origin/x. Never an option. */
export function checkRef(ref: string): string {
  if (!ref || ref.length > 200 || ref.startsWith("-") || !/^[A-Za-z0-9._/@^~{}-]+$/.test(ref) || ref.includes("..") || ref.includes("@{")) {
    throw new GitError(`"${ref}" is not a branch, tag or commit name Tripwire will pass to git`);
  }
  return ref;
}

const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|[^/]*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)[^/]*|\.npmrc|\.netrc|credentials(\.json)?)$/i;
/** Files Tripwire's own rules keep from every agent (the demo's answer key). */
const OFF_LIMITS = /(^|\/)demo-target\/(ANSWERS\.md|scripts\/verify-bugs\.mjs)$/i;

/** A repo-relative path an agent asked for. No absolute paths, no `..`, no secrets. */
export function checkPath(path: string): string {
  const p = path.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!p || p.length > 500 || p.startsWith("/") || /^[a-z]:/i.test(p) || p.startsWith("-") || p.split("/").includes("..") || p.includes("\0")) {
    throw new GitError(`"${path}" is not a path inside the repository`);
  }
  if (SECRET.test(p)) throw new GitError(`${p} can hold secrets, so Tripwire never reads it`);
  if (OFF_LIMITS.test(p)) throw new GitError(`${p} is off limits to agents`);
  return p;
}
export const isSecretPath = (p: string) => SECRET.test(p.replaceAll("\\", "/")) || OFF_LIMITS.test(p.replaceAll("\\", "/"));

export async function isRepo(dir: string) {
  return (await git(dir, ["rev-parse", "--is-inside-work-tree"], { allowFail: true })).trim() === "true";
}
export async function repoTop(dir: string) { return (await git(dir, ["rev-parse", "--show-toplevel"])).trim(); }

/** Full sha of a commit-ish, or a clear error. */
export async function resolveRef(repo: string, ref: string) {
  const out = (await git(repo, ["rev-parse", "--verify", "--quiet", `${checkRef(ref)}^{commit}`], { allowFail: true })).trim();
  if (!/^[0-9a-f]{40,64}$/.test(out)) throw new GitError(`No commit called "${ref}" in ${repo}. Fetch it first (git fetch origin ${ref}).`);
  return out;
}

export async function mergeBase(repo: string, base: string, head: string) {
  return (await git(repo, ["merge-base", checkRef(base), checkRef(head)])).trim();
}

export async function commitTitle(repo: string, ref: string) {
  return (await git(repo, ["log", "-1", "--format=%s", checkRef(ref)], { allowFail: true })).trim();
}

const STATUS: Record<string, ChangeType> = { A: "added", M: "modified", D: "deleted", R: "renamed", C: "copied", T: "type" };

/** Every file changed on `head` since it left `base` (three-dot diff), with line counts. */
export async function changedFiles(repo: string, base: string, head: string): Promise<ChangedFile[]> {
  const range = `${checkRef(base)}...${checkRef(head)}`;
  const names = (await git(repo, ["diff", "--name-status", "-z", "-M", range, "--"])).split("\0");
  const files: ChangedFile[] = [];
  for (let i = 0; i < names.length - 1;) {
    const code = names[i++];
    const status = STATUS[code[0]] ?? "modified";
    if (status === "renamed" || status === "copied") files.push({ oldPath: names[i++], path: names[i++], status, additions: 0, deletions: 0, binary: false });
    else files.push({ path: names[i++], status, additions: 0, deletions: 0, binary: false });
  }
  const nums = (await git(repo, ["diff", "--numstat", "-z", "-M", range, "--"])).split("\0");
  for (let i = 0; i < nums.length - 1;) {
    const [add, del, p] = nums[i++].split("\t");
    let path = p;
    if (!p) { i++; path = nums[i++]; } // rename: "add\tdel\t" then old path, new path
    const f = files.find((x) => x.path === path);
    if (!f) continue;
    f.binary = add === "-";
    f.additions = Number(add) || 0;
    f.deletions = Number(del) || 0;
  }
  return files;
}

/** The unified diff for one file or for all of them, cut to `maxChars`. Secret files show only their name. */
export async function diffText(repo: string, base: string, head: string, opts: { path?: string; maxChars?: number; context?: number } = {}) {
  const range = `${checkRef(base)}...${checkRef(head)}`;
  const max = opts.maxChars ?? 40_000;
  if (opts.path) {
    const p = checkPath(opts.path);
    return cut(await git(repo, ["diff", `-U${opts.context ?? 3}`, "-M", range, "--", p]), max);
  }
  const files = await changedFiles(repo, base, head);
  const safe = files.filter((f) => !isSecretPath(f.path) && !(f.oldPath && isSecretPath(f.oldPath)));
  const hidden = files.length - safe.length;
  const text = safe.length ? await git(repo, ["diff", `-U${opts.context ?? 3}`, "-M", range, "--", ...safe.map((f) => f.path)]) : "";
  return cut(text, max) + (hidden ? `\n(${hidden} file(s) that can hold secrets are left out)` : "");
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (cut at ${max} characters; ask for one file with path)` : s);

/** The line ranges each file changed on the head side, from a diff with no context. A pure deletion counts as the line it was removed at. */
export async function changedLines(repo: string, base: string, head: string, paths: string[]): Promise<Map<string, [number, number][]>> {
  const out = new Map<string, [number, number][]>();
  if (!paths.length) return out;
  const text = await git(repo, ["diff", "-U0", "--no-color", "-M", `${checkRef(base)}...${checkRef(head)}`, "--", ...paths.map(checkPath)]);
  let file: string | undefined;
  for (const line of text.split("\n")) {
    const f = /^\+\+\+ b\/(.+)$/.exec(line);
    if (f) { file = f[1]; out.set(file, []); continue; }
    if (line.startsWith("+++ /dev/null")) { file = undefined; continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!h || !file) continue;
    const start = Number(h[1]), n = h[2] === undefined ? 1 : Number(h[2]);
    // A deletion is reported at the line before the gap: count both lines around it.
    out.get(file)!.push(n === 0 ? [Math.max(1, start), start + 1] : [start, start + n - 1]);
  }
  return out;
}

/** Source files at a ref, optionally under a folder or matching a simple pattern. */
export async function listFiles(repo: string, ref: string, opts: { under?: string; match?: string; limit?: number } = {}) {
  const args = ["ls-tree", "-r", "--name-only", "-z", checkRef(ref)];
  if (opts.under) args.push("--", checkPath(opts.under));
  let files = (await git(repo, args)).split("\0").filter(Boolean).filter((f) => !isSecretPath(f));
  if (opts.match) {
    const re = new RegExp(opts.match.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, "."), "i");
    files = files.filter((f) => re.test(f));
  }
  const limit = opts.limit ?? 500;
  return { files: files.slice(0, limit), total: files.length, truncated: files.length > limit };
}

/** One file's text at a ref (binary files and secrets are refused). */
export async function readAt(repo: string, ref: string, path: string, maxChars = 60_000) {
  const p = checkPath(path);
  const spec = `${checkRef(ref)}:${p}`;
  const type = (await git(repo, ["cat-file", "-t", spec], { allowFail: true })).trim();
  if (type !== "blob") throw new GitError(type === "tree" ? `${p} is a folder at ${ref}; use git.files` : `${p} does not exist at ${ref}`);
  const out = await git(repo, ["show", spec]);
  if (out.slice(0, 8000).includes("\0")) return { path: p, ref, binary: true, text: "" };
  return { path: p, ref, binary: false, text: cut(out, maxChars), lines: out.split("\n").length };
}

/** Lines in the files at `ref` that mention `needle` (to find importers of a changed module). */
export async function grepAt(repo: string, ref: string, needle: string, limit = 80) {
  if (!needle || needle.length > 200) throw new GitError("search text must be 1 to 200 characters");
  const out = await git(repo, ["grep", "-n", "-I", "-F", "--no-color", "-e", needle, checkRef(ref), "--"], { allowFail: true });
  const lines = out.split("\n").filter(Boolean).map((l) => l.replace(`${ref}:`, "")).filter((l) => !isSecretPath(l.split(":")[0]));
  return { matches: lines.slice(0, limit), total: lines.length };
}

/** The Change Impact agent's tools: diff, file list, read and search, fixed to this PR's two refs. */
export function gitTools(repo: string, base: string, head: string): Tool[] {
  const refOf = (r?: string) => {
    if (!r || r === "head" || r === head) return head;
    if (r === "base" || r === base) return base;
    throw new GitError(`only this PR's refs can be read: "base" (${base}) or "head" (${head})`);
  };
  return [
    defineTool({
      name: "git.diff",
      description: "What changed on this branch since it left the base branch. With no path: the file list with change type and line counts, plus the whole diff (cut to fit). With path: that file's diff.",
      schema: z.object({ path: z.string().optional(), context: z.number().int().min(0).max(30).default(3) }),
      run: async (i) => {
        if (i.path) return { path: i.path, diff: await diffText(repo, base, head, { path: i.path, context: i.context }) };
        const files = await changedFiles(repo, base, head);
        return { base, head, files, diff: await diffText(repo, base, head, { context: i.context, maxChars: 30_000 }) };
      },
    }),
    defineTool({
      name: "git.files",
      description: "List source files at head (or base), optionally under a folder or matching a pattern such as *.ts.",
      schema: z.object({ under: z.string().optional(), match: z.string().optional(), ref: z.enum(["head", "base"]).default("head") }),
      run: async (i) => listFiles(repo, refOf(i.ref), { under: i.under, match: i.match }),
    }),
    defineTool({
      name: "git.read",
      description: "Read one file at head (default) or base.",
      schema: z.object({ path: z.string(), ref: z.enum(["head", "base"]).default("head") }),
      run: async (i) => readAt(repo, refOf(i.ref), i.path),
    }),
    defineTool({
      name: "git.grep",
      description: "Find lines that mention some text at head (default) or base, for example a changed function or module name, to follow importers.",
      schema: z.object({ text: z.string(), ref: z.enum(["head", "base"]).default("head") }),
      run: async (i) => grepAt(repo, refOf(i.ref), i.text),
    }),
  ];
}
