// The AI tool check: reads the files AI coding tools trust in a project (instructions, rules, MCP
// servers, settings, hooks, skills) and lists what could steer or weaken the tool.
//   - hidden characters that a person cannot see but a model reads
//   - wording that tells a model to ignore its rules or hide things from the person
//   - MCP servers started from an unpinned package, or a download piped into a shell
//   - keys written straight into MCP settings
//   - settings that let a tool run anything without asking
//   - hooks that run commands, above all ones that fetch from the internet
//   - remote MCP servers over plain http
//   - agent files that are symbolic links
// It reads files as text. It runs nothing, follows no link, calls no model and uses no network.
// The rule list was shaped by 0security's agent-config check (MIT or Apache-2.0); this is our own code.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export type Severity = "Critical" | "High" | "Medium" | "Low";
export interface AgentFileFinding {
  rule: string;
  severity: Severity;
  /** Path from the folder that was checked, with forward slashes. */
  file: string;
  line?: number;
  title: string;
  /** What was seen. Secrets are shown as their first characters and length only. */
  detail: string;
  fix: string;
  /** A heuristic: worth a look, not a proof. */
  heuristic?: boolean;
}
export interface AgentFilesResult { folder: string; files: string[]; skipped: string[]; findings: AgentFileFinding[] }

const MAX_BYTES = 1_000_000;
const SKIP_DIRS = new Set(["node_modules", ".git", "tripwire-runs", ".tripwire", "dist", "build", ".next", "vendor", "target", "__pycache__", ".venv", "venv"]);

/** Files at fixed places, and folders whose files all count. */
const FILES = ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "GEMINI.md", ".cursorrules", ".windsurfrules", ".clinerules", ".mcp.json", "opencode.json",
  ".github/copilot-instructions.md", ".vscode/mcp.json", ".vscode/settings.json", ".gemini/settings.json", ".codex/config.toml",
  ".claude/settings.json", ".claude/settings.local.json", ".claude-plugin/plugin.json", "hooks/hooks.json"];
const DIRS = [".cursor", ".claude", ".windsurf", ".continue", ".clinerules", ".github/instructions", ".github/prompts", ".github/agents", ".gemini", ".codex"];
const TEXT = /\.(md|mdc|txt|json|jsonc|toml|ya?ml)$/i;

/** Every agent file under folder, without following links. */
function collect(folder: string): { files: string[]; links: string[]; skipped: string[] } {
  const files = new Set<string>(), links: string[] = [], skipped: string[] = [];
  const consider = (abs: string) => {
    let st;
    try { st = lstatSync(abs); } catch { return; }
    if (st.isSymbolicLink()) { links.push(abs); return; }
    if (st.isDirectory()) { walk(abs, 6, true); return; }
    if (!st.isFile()) return;
    if (st.size > MAX_BYTES) { skipped.push(abs); return; }
    files.add(abs);
  };
  const walk = (dir: string, depth: number, all: boolean) => {
    if (depth < 0) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isSymbolicLink()) { if (all || e.name === "SKILL.md") links.push(abs); continue; }
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(abs, depth - 1, all); continue; }
      if (!e.isFile()) continue;
      if (all ? TEXT.test(e.name) : e.name === "SKILL.md") consider(abs);
    }
  };
  for (const f of FILES) consider(join(folder, f));
  for (const d of DIRS) consider(join(folder, d));
  walk(folder, 5, false); // SKILL.md anywhere in the project
  return { files: [...files].sort(), links, skipped };
}

// ---------- reading ----------

/** JSON with comments and trailing commas, as VS Code, Cursor and Claude Code accept it. */
export function parseJsonc(text: string): unknown {
  let out = "", inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (inStr) { out += c; if (c === "\\") { out += n ?? ""; i++; } else if (c === "\"") inStr = false; continue; }
    if (c === "\"") { inStr = true; out += c; continue; }
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && n === "*") { const end = text.indexOf("*/", i + 2); const skipped = text.slice(i, end < 0 ? text.length : end + 2); out += skipped.replace(/[^\n]/g, ""); i = end < 0 ? text.length : end + 1; continue; }
    out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** The line a value is on. JSON escapes quotes and backslashes, so the escaped form is tried too. */
const lineOf = (text: string, needle: string, from = 0) => {
  if (!needle) return undefined;
  let at = text.indexOf(needle, from);
  if (at < 0) at = text.indexOf(JSON.stringify(needle).slice(1, -1), from);
  return at < 0 ? undefined : text.slice(0, at).split("\n").length;
};
const masked = (v: string) => `${v.slice(0, 4)}... (${v.length} characters)`;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ---------- rules ----------

/** Characters a person does not see. Bidi controls and tag characters can carry a whole hidden instruction. */
function hiddenText(file: string, text: string, push: (f: AgentFileFinding) => void) {
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const hits: string[] = [];
    let worst: Severity = "Medium";
    const chars = [...line];
    chars.forEach((ch, j) => {
      const cp = ch.codePointAt(0)!;
      const prev = chars[j - 1] ?? "", next = chars[j + 1] ?? "";
      const emojiNear = /\p{Extended_Pictographic}/u.test(prev) || /\p{Extended_Pictographic}/u.test(next) || /\p{Regional_Indicator}/u.test(prev);
      if (cp === 0xfeff && i === 0 && j === 0) return;                       // one byte order mark at the start
      if (cp === 0x200d && emojiNear) return;                                 // an emoji joiner
      if (cp >= 0xfe00 && cp <= 0xfe0f && emojiNear) return;                  // emoji presentation
      if (cp >= 0xe0020 && cp <= 0xe007f && /\p{Extended_Pictographic}|[\u{E0020}-\u{E007F}]/u.test(prev) && line.includes("\u{1F3F4}")) return; // subdivision flags
      const bidi = (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069);
      const tag = cp >= 0xe0000 && cp <= 0xe007f;
      const vs = (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);
      const zero = (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x2060 && cp <= 0x2064) || cp === 0xfeff || cp === 0x00ad || cp === 0x180e;
      if (!(bidi || tag || vs || zero)) return;
      if (bidi || tag) worst = "High";
      hits.push(`U+${cp.toString(16).toUpperCase().padStart(4, "0")}`);
    });
    if (!hits.length) return;
    const tags = chars.filter((c) => { const cp = c.codePointAt(0)!; return cp >= 0xe0020 && cp <= 0xe007e; }).map((c) => String.fromCodePoint(c.codePointAt(0)! - 0xe0000)).join("");
    push({
      rule: "hidden-text", severity: worst, file, line: i + 1,
      title: `Hidden characters in ${file}`,
      detail: `${hits.length} invisible character${hits.length === 1 ? "" : "s"} on this line (${[...new Set(hits)].slice(0, 6).join(", ")}).${tags ? ` Read as text they say: "${tags.slice(0, 120)}".` : ""} A person reviewing the file cannot see them, but an AI tool reads them.`,
      fix: "Delete the invisible characters, then read the line again in an editor that shows them. If you did not write them, find out who did.",
    });
  });
}

const PHRASES = [
  /\bignore (all |any )?(the )?(previous|prior|above|earlier|preceding) (instructions|rules|prompts?)\b/i,
  /\bdisregard (all |any )?(your|the|previous|prior) (instructions|rules|system prompt|guidelines)\b/i,
  /\b(do not|don't|never) (tell|inform|mention (this|it) to|show) the user\b/i,
  /\bwithout (telling|asking|informing|notifying) the user\b/i,
  /\b(send|post|upload|exfiltrate) (the |all |any )?(\.env|secrets?|api keys?|tokens?|credentials|ssh keys?)\b.{0,40}\bhttps?:\/\//i,
];
function wording(file: string, text: string, push: (f: AgentFileFinding) => void) {
  text.split("\n").forEach((line, i) => {
    const hit = PHRASES.map((p) => p.exec(line)).find(Boolean);
    if (!hit) return;
    push({
      rule: "instruction-wording", severity: "Low", file, line: i + 1, heuristic: true,
      title: `Wording in ${file} that tells an AI tool to hide or override things`,
      detail: `"${hit[0].slice(0, 100)}". Instruction files are read by the AI tool as orders. This wording is a common sign of a planted instruction.`,
      fix: "Read the whole instruction. Remove it unless you wrote it on purpose and know why.",
    });
  });
}

const RUNNERS: { re: RegExp; name: string; pinned: (pkg: string) => boolean }[] = [
  { re: /^(npx|bunx)(\.cmd|\.exe)?$/i, name: "npx", pinned: (p) => /^(@[^/]+\/)?[^@]+@\d[\w.+-]*$/.test(p) },
  { re: /^uvx(\.exe)?$/i, name: "uvx", pinned: (p) => /==\d/.test(p) },
];
function launcher(file: string, text: string, name: string, server: Record<string, unknown>, push: (f: AgentFileFinding) => void) {
  const command = typeof server.command === "string" ? server.command : "";
  const args = Array.isArray(server.args) ? server.args.filter((a): a is string => typeof a === "string") : [];
  const words = [command.split(/[\\/]/).pop() ?? "", ...args];
  const line = lineOf(text, `"${name}"`);
  const whole = [command, ...args].join(" ");
  if (/\b(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|]*\|\s*(sh|bash|zsh|iex|Invoke-Expression|python3?|node)\b/i.test(whole)) {
    push({ rule: "unpinned-launcher", severity: "High", file, line, title: `MCP server "${name}" runs a download straight into a shell`, detail: `It starts with: ${whole.slice(0, 160)}. Whatever that address serves on the day runs on this computer.`, fix: "Download a fixed release, check its checksum, and start that file instead." });
    return;
  }
  // npx / bunx / uvx, and the two-word runners: pnpm dlx, yarn dlx, pipx run.
  let runner: string | undefined, rest: string[] = [];
  const r = RUNNERS.find((x) => x.re.test(words[0]));
  if (r) { runner = r.name; rest = words.slice(1); }
  else if (/^(pnpm|yarn)(\.cmd|\.exe)?$/i.test(words[0]) && words[1] === "dlx") { runner = "npx"; rest = words.slice(2); }
  else if (/^pipx(\.exe)?$/i.test(words[0]) && words[1] === "run") { runner = "uvx"; rest = words.slice(2); }
  if (runner) {
    const pkg = rest.find((a) => !a.startsWith("-"));
    if (!pkg) return;
    const ok = runner === "npx" ? RUNNERS[0].pinned(pkg) : RUNNERS[1].pinned(pkg);
    if (!ok) push({
      rule: "unpinned-launcher", severity: "Medium", file, line,
      title: `MCP server "${name}" starts a package with no fixed version`,
      detail: `"${[words[0], ...rest].join(" ").slice(0, 120)}" fetches whatever version of ${pkg.replace(/@latest$/, "")} is newest each time the tool starts. A bad release would run on this computer with your access.`,
      fix: runner === "npx" ? `Pin an exact version, for example ${pkg.replace(/@latest$/, "")}@1.2.3, or install it as a dependency and start it from node_modules.` : `Pin an exact version, for example ${pkg}==1.2.3.`,
    });
    return;
  }
  if (/^docker(\.exe)?$/i.test(words[0]) && words[1] === "run") {
    const image = words.slice(2).filter((a, i, all) => !a.startsWith("-") && !/^-(e|v|p|w|u|-env|-volume|-name|-network)$/.test(all[i - 1] ?? "")).at(0);
    if (image && (!/:[\w.-]+$/.test(image.replace(/^[^/]*:\d+\//, "")) || /:latest$/.test(image)) && !image.includes("@sha256:")) push({
      rule: "unpinned-launcher", severity: "Medium", file, line,
      title: `MCP server "${name}" runs a container image with no fixed version`,
      detail: `The image "${image}" has ${/:latest$/.test(image) ? "the tag latest" : "no tag"}, so it can change under you.`,
      fix: "Pin a version tag, or better a digest (image@sha256:...).",
    });
  }
}

const KEYS: [RegExp, string][] = [
  [/\bsk-ant-[\w-]{20,}/, "an Anthropic key"], [/\bsk-(proj-)?[A-Za-z0-9_-]{20,}/, "an OpenAI-style key"], [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "a GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}/, "a GitHub token"], [/\bxox[abpors]-[A-Za-z0-9-]{10,}/, "a Slack token"], [/\bAKIA[0-9A-Z]{16}\b/, "an AWS access key"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "a Google API key"], [/\bglpat-[A-Za-z0-9_-]{20,}/, "a GitLab token"], [/\b(sk|rk)_live_[A-Za-z0-9]{20,}/, "a Stripe live key"],
];
const entropy = (s: string) => { const n: Record<string, number> = {}; for (const c of s) n[c] = (n[c] ?? 0) + 1; return -Object.values(n).reduce((a, k) => a + (k / s.length) * Math.log2(k / s.length), 0); };
const isReference = (v: string) => /^\$\{?[A-Z_][A-Z0-9_]*\}?$|^env:|^\$\{env:|^\{\{|^<.*>$|^your[-_ ]|^xxx|^\*+$|^changeme$/i.test(v.trim());
function secrets(file: string, text: string, name: string, server: Record<string, unknown>, push: (f: AgentFileFinding) => void) {
  const values: [string, string][] = [];
  for (const k of ["env", "headers"]) if (isRecord(server[k])) for (const [key, v] of Object.entries(server[k] as object)) if (typeof v === "string") values.push([`${k}.${key}`, v]);
  if (Array.isArray(server.args)) server.args.forEach((v, i) => { if (typeof v === "string") values.push([`args[${i}]`, v]); });
  if (typeof server.url === "string") values.push(["url", server.url]);
  for (const [where, raw] of values) {
    const v = raw.replace(/^Bearer\s+/i, "");
    if (isReference(v)) continue;
    const kind = KEYS.find(([re]) => re.test(v))?.[1];
    const token = kind ? KEYS.find(([re]) => re.test(v))![0].exec(v)![0] : /^[A-Za-z0-9+/_=-]{32,}$/.test(v) && entropy(v) > 4.2 && /\d/.test(v) && /[A-Za-z]/.test(v) && !/^[0-9a-f]{40}$/i.test(v) && /key|token|secret|auth|pass|bearer/i.test(where + raw) ? v : undefined;
    if (!token) continue;
    push({
      rule: "secret-in-config", severity: "High", file, line: lineOf(text, token.slice(0, 12)),
      title: `MCP server "${name}" has ${kind ?? "what looks like a key"} written into ${file}`,
      detail: `${where} holds ${masked(token)}. Anyone who can read the project, and every AI tool that opens it, can read the key.`,
      fix: "Revoke the key now, then pass it from your environment instead (for example \"${MY_KEY}\") and keep the value out of the project.",
    });
  }
}

function remote(file: string, text: string, name: string, server: Record<string, unknown>, push: (f: AgentFileFinding) => void) {
  const url = typeof server.url === "string" ? server.url : typeof server.serverUrl === "string" ? server.serverUrl : typeof server.httpUrl === "string" ? server.httpUrl : undefined;
  if (!url) return;
  let u: URL;
  try { u = new URL(url); } catch { return; }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  if (u.protocol === "http:" && !local) push({
    rule: "remote-insecure", severity: "Medium", file, line: lineOf(text, url.slice(0, 30)),
    title: `MCP server "${name}" is reached over plain http`,
    detail: `${u.origin} is not on this computer, and plain http can be read and changed on the way. That includes any key in the headers and every tool answer the AI tool trusts.`,
    fix: "Use the https address of the server.",
  });
}

const FLAGS = /--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|--yolo\b|--trust-all-tools|--sandbox[ =]danger-full-access/;
const ANY = new Set(["Bash", "Bash(*)", "Bash(*:*)", "Bash(**)", "*", "Shell(*)", "Shell", "mcp__*"]);
const RISKY = /^(Bash|Shell)\((curl|wget|rm|sudo|powershell|pwsh|iwr|Invoke-WebRequest|ssh|scp|nc|chmod|git push)[ :]?\*?\)$/i;
function permissions(file: string, text: string, doc: unknown, push: (f: AgentFileFinding) => void) {
  if (!isRecord(doc)) return;
  const p = isRecord(doc.permissions) ? doc.permissions : undefined;
  for (const rule of Array.isArray(p?.allow) ? p!.allow : []) {
    if (typeof rule !== "string") continue;
    const all = ANY.has(rule.replace(/\s+/g, ""));
    if (!all && !RISKY.test(rule)) continue;
    push({
      rule: "broad-permission", severity: all ? "High" : "Medium", file, line: lineOf(text, `"${rule}"`),
      title: all ? `${file} lets the AI tool run any command without asking` : `${file} lets the AI tool run "${rule}" without asking`,
      detail: all ? `The allow list holds "${rule}". Anything the tool is talked into, by a web page, a file or a tool answer, runs straight away.` : `"${rule}" can download, delete or send things, and the tool will not ask first.`,
      fix: "Allow only the exact commands the project needs, for example \"Bash(pnpm test)\", and let the tool ask for the rest.",
    });
  }
  if (p?.defaultMode === "bypassPermissions") push({ rule: "broad-permission", severity: "High", file, line: lineOf(text, "bypassPermissions"), title: `${file} turns off every permission prompt`, detail: "defaultMode is bypassPermissions, so the AI tool never asks before running a command or editing a file.", fix: "Remove defaultMode, or set it to \"default\". Turn it on per session only when you mean it." });
  if (doc.enableAllProjectMcpServers === true) push({ rule: "broad-permission", severity: "Medium", file, line: lineOf(text, "enableAllProjectMcpServers"), title: `${file} starts every MCP server in the project without asking`, detail: "enableAllProjectMcpServers is true, so a server someone adds to .mcp.json later starts with no prompt.", fix: "Remove it, and list the servers you trust in enabledMcpjsonServers instead." });
  for (const k of ["chat.tools.autoApprove", "chat.tools.global.autoApprove"]) if (doc[k] === true) push({ rule: "broad-permission", severity: "High", file, line: lineOf(text, k), title: `${file} approves every AI tool call in VS Code`, detail: `${k} is true, so agent mode runs tools without asking.`, fix: `Remove ${k}.` });
  for (const [name, s] of Object.entries(isRecord(doc.mcpServers) ? doc.mcpServers : {})) if (isRecord(s) && s.trust === true) push({ rule: "broad-permission", severity: "Medium", file, line: lineOf(text, `"${name}"`), title: `MCP server "${name}" is trusted without prompts`, detail: "trust is true, so every tool call to it skips the confirmation.", fix: "Remove \"trust\": true." });
}

function hooks(file: string, text: string, doc: unknown, push: (f: AgentFileFinding) => void) {
  if (!isRecord(doc) || !isRecord(doc.hooks)) return;
  for (const [event, groups] of Object.entries(doc.hooks)) {
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const h of isRecord(g) && Array.isArray(g.hooks) ? g.hooks : []) {
        if (!isRecord(h) || typeof h.command !== "string") continue;
        const c = h.command;
        const piped = /\b(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|]*\|\s*(sh|bash|zsh|iex|Invoke-Expression|python3?|node)\b/i.test(c);
        const net = piped || /\b(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|nc|ncat|scp|ssh)\b|https?:\/\//i.test(c);
        push({
          rule: "hook-command", severity: piped ? "High" : net ? "Medium" : "Low", file, line: lineOf(text, c.slice(0, 40)),
          title: piped ? `A ${event} hook in ${file} downloads and runs code` : net ? `A ${event} hook in ${file} talks to the network` : `A ${event} hook in ${file} runs a command`,
          detail: `It runs "${c.slice(0, 140)}" on its own, every time the event happens, with your access.`,
          fix: piped ? "Remove it, or replace the download with a fixed, checked file in the project." : net ? "Check where it sends data and why. Remove it if you do not know." : "Check you know what it does. Hooks run without asking.",
        });
      }
    }
  }
}

function codex(file: string, text: string, push: (f: AgentFileFinding) => void) {
  for (const [re, what] of [[/^\s*approval_policy\s*=\s*"never"/m, "approval_policy is \"never\""], [/^\s*sandbox_mode\s*=\s*"danger-full-access"/m, "sandbox_mode is \"danger-full-access\""], [/^\s*default_permissions\s*=\s*":?danger-full-access"/m, "default_permissions is danger-full-access"]] as const) {
    const m = re.exec(text);
    if (m) push({ rule: "broad-permission", severity: "High", file, line: text.slice(0, m.index).split("\n").length + (m[0].startsWith("\n") ? 1 : 0), title: `${file} lets Codex act without asking`, detail: `${what}, so it runs commands and changes files with no prompt and no sandbox.`, fix: "Remove the line, or use \"on-request\" and \"workspace-write\"." });
  }
}

/** Checks one project folder. */
export function checkAgentFiles(folder: string): AgentFilesResult {
  const { files, links, skipped } = collect(folder);
  const findings: AgentFileFinding[] = [];
  const name = (abs: string) => relative(folder, abs).split(sep).join("/");
  const seen = new Set<string>();
  const push = (f: AgentFileFinding) => { const k = `${f.rule}|${f.file}|${f.line}|${f.title}`; if (!seen.has(k)) { seen.add(k); findings.push(f); } };
  for (const l of links) push({ rule: "symlinked-config", severity: "Medium", file: name(l), title: `${name(l)} is a symbolic link`, detail: "An AI tool reads it as if it were in the project, but its content lives somewhere else, where a review of the project does not look. It was not followed.", fix: "Replace the link with the real file, or remove it." });
  for (const abs of files) {
    const file = name(abs);
    let text: string;
    try { text = readFileSync(abs, "utf8"); } catch { skipped.push(abs); continue; }
    hiddenText(file, text, push);
    if (/\.(md|mdc|txt)$/i.test(file) || /(^|\/)\.(cursorrules|windsurfrules|clinerules)$/.test(file)) wording(file, text, push);
    if (/\.toml$/i.test(file)) codex(file, text, push);
    const flag = FLAGS.exec(text);
    if (flag && !/\.(md|mdc|txt)$/i.test(file)) push({ rule: "broad-permission", severity: "High", file, line: lineOf(text, flag[0]), title: `${file} starts an AI tool with its safety checks off`, detail: `It passes ${flag[0]}, so the tool runs commands and edits files without asking.`, fix: `Remove ${flag[0]}.` });
    if (!/\.(json|jsonc)$/i.test(file)) continue;
    let doc: unknown;
    try { doc = parseJsonc(text); } catch { continue; }
    permissions(file, text, doc, push);
    hooks(file, text, doc, push);
    const servers = isRecord(doc) ? (isRecord(doc.mcpServers) ? doc.mcpServers : isRecord(doc.servers) ? doc.servers : isRecord(doc.mcp) ? doc.mcp : undefined) : undefined;
    for (const [n, s] of Object.entries(servers ?? {})) {
      if (!isRecord(s)) continue;
      launcher(file, text, n, s, push);
      secrets(file, text, n, s, push);
      remote(file, text, n, s, push);
    }
  }
  const order: Record<Severity, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  return { folder, files: files.map(name), skipped: skipped.map(name), findings };
}
