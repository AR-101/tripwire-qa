// Release check for docs and copy: every relative Markdown link resolves, and no em dashes.
// usage: node scripts/check-docs.mjs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", ".git", "tripwire-runs", ".tripwire", ".next", "out", "generated", ".arena", "demo-target"]);
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p); else files.push(p);
  }
})(root);

const problems = [];
const rel = (p) => relative(root, p).replaceAll("\\", "/");
for (const f of files.filter((f) => f.endsWith(".md"))) {
  const text = readFileSync(f, "utf8").replace(/```[\s\S]*?```/g, "");
  for (const m of text.matchAll(/\]\(([^)\s]+)\)|(?:src|href|srcset)="([^"]+)"/g)) {
    const link = (m[1] ?? m[2]).split("#")[0];
    if (!link || /^(https?:|mailto:|#)/.test(link) || link.startsWith("<")) continue;
    if (!existsSync(resolve(dirname(f), decodeURIComponent(link)))) problems.push(`${rel(f)}: broken link ${link}`);
  }
}
// SPEC.md is the original design brief and keeps its own punctuation.
const COPY = files.filter((f) => /\.(md|tsx|yml|yaml)$/.test(f) || /packages[\/]cli[\/]src[\/]help\.ts$/.test(f)).filter((f) => rel(f) !== "SPEC.md");
for (const f of COPY) {
  readFileSync(f, "utf8").split("\n").forEach((line, i) => { if (line.includes("\u2014")) problems.push(`${rel(f)}:${i + 1}: em dash`); });
}
if (problems.length) { console.error(problems.join("\n")); console.error(`\n${problems.length} problem(s).`); process.exit(1); }
console.log(`docs check: ${files.filter((f) => f.endsWith(".md")).length} Markdown files, links resolve, no em dashes.`);
