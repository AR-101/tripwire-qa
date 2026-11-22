// Playbooks screen: read and edit playbooks/*.md and the custom playbooks the Lead wrote
// (playbooks/custom/*.md). Saves are checked with the same rules as pnpm check:playbooks.
// Claude Code mode reads generated copies in .claude/agents/, so a save offers a sync.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkPlaybook, isSharedPlaybook } from "@tripwire/core";
import { HttpError, PLAYBOOKS_DIR, ROOT } from "./paths.ts";

// Shared playbooks start with an underscore (_shared-rules, _tools); no dots or slashes beyond custom/.
const NAME = /^(custom\/)?_?[a-z0-9][a-z0-9_-]{0,60}$/;

function fileFor(name: string) {
  if (!NAME.test(name)) throw new HttpError(404, "no such playbook");
  const f = join(PLAYBOOKS_DIR, `${name}.md`);
  if (!existsSync(f)) throw new HttpError(404, "no such playbook");
  return f;
}

const sharedName = (name: string) => !name.startsWith("custom/") && isSharedPlaybook(name);

function describe(name: string, file: string) {
  const text = readFileSync(file, "utf8");
  const title = /^# (.+)$/m.exec(text)?.[1]?.trim() ?? name;
  // Agent playbooks have a Mission section; shared ones (rules, tools, bug format) open with a plain paragraph instead.
  const prose = text.replace(/^# .+$/m, "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^(#|\||-|\d+\.|```|>)/.test(p))?.replace(/\s+/g, " ") ?? "";
  const mission = text.split(/^## Mission\s*$/m)[1]?.split(/^## /m)[0]?.trim().split(/\n\s*\n/)[0]?.replace(/\s+/g, " ") || prose;
  const check = checkPlaybook(text, sharedName(name));
  return {
    name, title, kind: name.startsWith("custom/") ? "custom" : sharedName(name) ? "shared" : "agent",
    mission: mission.length > 260 ? mission.slice(0, 257) + "..." : mission,
    lines: text.split("\n").length, updatedAt: statSync(file).mtime.toISOString(), ok: check.ok, problems: check.problems, examples: check.examples,
  };
}

export function listPlaybooks() {
  const out = readdirSync(PLAYBOOKS_DIR).filter((f) => f.endsWith(".md")).map((f) => describe(f.slice(0, -3), join(PLAYBOOKS_DIR, f)));
  const custom = join(PLAYBOOKS_DIR, "custom");
  if (existsSync(custom)) for (const f of readdirSync(custom).filter((x) => x.endsWith(".md"))) out.push(describe(`custom/${f.slice(0, -3)}`, join(custom, f)));
  const order = { agent: 0, custom: 1, shared: 2 } as const;
  return out.sort((a, b) => order[a.kind as keyof typeof order] - order[b.kind as keyof typeof order] || a.name.localeCompare(b.name));
}

export function getPlaybook(name: string) {
  const f = fileFor(name);
  return { ...describe(name, f), content: readFileSync(f, "utf8") };
}

export function savePlaybook(name: string, content: unknown) {
  const f = fileFor(name);
  if (typeof content !== "string" || content.length > 300_000) throw new HttpError(400, "send the playbook as text (under 300 KB)");
  const text = content.replace(/\r\n/g, "\n");
  const check = checkPlaybook(text, sharedName(name));
  if (!check.ok) throw new HttpError(422, `Not saved: ${check.problems.join("; ")}.`);
  writeFileSync(f, text.endsWith("\n") ? text : text + "\n");
  return { ...describe(name, f), saved: true };
}

/** Regenerates .claude/agents from the playbooks (Claude Code mode uses those copies). */
export function syncAgents(): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [join(ROOT, "scripts", "sync-agents.mjs")], { cwd: ROOT, timeout: 60_000 }, (err, stdout, stderr) => {
      resolve({ ok: !err, output: `${stdout}${stderr}`.trim().slice(-2000) });
    });
  });
}
