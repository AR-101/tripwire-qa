// Playbook rules shared by the Lead's agent.define, the dashboard editor and
// scripts/check-playbooks.mjs: the standard sections, two worked examples, a title, no em dashes.

export const PLAYBOOK_SECTIONS = [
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

/** Files in playbooks/ that are shared material rather than an agent's playbook. */
export const isSharedPlaybook = (name: string) => name.startsWith("_") || name === "bug-report-format";

export function checkPlaybook(text: string, shared = false): { ok: boolean; problems: string[]; examples: number } {
  const problems: string[] = [];
  if (!/^# .+/.test(text)) problems.push("needs a '# <Name> Playbook' title on the first line");
  if (text.includes("—")) problems.push("uses an em dash; use a colon, comma or full stop instead");
  let examples = 0;
  if (!shared) {
    const headings = [...text.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1].trim());
    const missing = PLAYBOOK_SECTIONS.filter((s) => !headings.includes(s));
    if (missing.length) problems.push(`missing sections: ${missing.join(", ")}`);
    const ex = text.split(/^##\s+Worked examples\s*$/m)[1]?.split(/^##\s/m)[0] ?? "";
    examples = (ex.match(/^###\s+/gm) || []).length;
    if (examples < 2) problems.push(`needs at least 2 worked examples (has ${examples})`);
  }
  return { ok: problems.length === 0, problems, examples };
}
