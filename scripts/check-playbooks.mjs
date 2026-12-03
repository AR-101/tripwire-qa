// Phase 1 acceptance check: every playbook exists, has every required
// section, and at least 2 worked examples. Run: pnpm check:playbooks
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "playbooks");

const AGENT_PLAYBOOKS = [
  "lead", "recon", "change-impact", "smoke", "functional", "regression",
  "end-to-end", "exploratory", "usability-accessibility", "cross-browser",
  "api", "performance", "payments", "forms", "security-hygiene", "report",
  "reviewer", "skeptic", "crowd-user", "sinhala-tamil",
];
const OTHER = ["_shared-rules", "_tools", "bug-report-format"];

const SECTIONS = [
  "Mission",
  "When the Lead should use this agent",
  "Inputs you will receive",
  "Procedure",
  "Techniques and checklists",
  "How to judge pass or fail",
  "Worked examples",
  "Common false positives to avoid",
  "Output schema",
  "Stop conditions",
];

let failed = 0;
const rows = [];

for (const name of OTHER) {
  const ok = existsSync(join(root, `${name}.md`));
  rows.push([name, ok ? "ok" : "MISSING", "", ""]);
  if (!ok) failed++;
}

for (const name of AGENT_PLAYBOOKS) {
  const file = join(root, `${name}.md`);
  if (!existsSync(file)) {
    rows.push([name, "MISSING", "", ""]);
    failed++;
    continue;
  }
  const text = readFileSync(file, "utf8");
  const headings = [...text.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1].trim());
  const missing = SECTIONS.filter((s) => !headings.includes(s));
  const ex = text.split(/^##\s+Worked examples\s*$/m)[1]?.split(/^##\s/m)[0] ?? "";
  const examples = (ex.match(/^###\s+/gm) || []).length;
  const emDash = text.includes("—");
  const problems = [];
  if (missing.length) problems.push(`missing: ${missing.join(", ")}`);
  if (examples < 2) problems.push(`only ${examples} worked examples`);
  if (!text.startsWith("# ")) problems.push("no title");
  if (emDash) problems.push("contains em dash");
  if (problems.length) failed++;
  rows.push([name, problems.length ? "FAIL" : "ok", `${examples} ex`, `${text.split("\n").length} lines`, problems.join("; ")]);
}

for (const r of rows) console.log(r.filter(Boolean).join("  |  "));
console.log(failed ? `\n${failed} problem(s)` : `\nAll ${AGENT_PLAYBOOKS.length + OTHER.length} playbooks pass.`);
process.exit(failed ? 1 : 0);
