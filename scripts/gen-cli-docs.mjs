// Writes docs/cli.md from the CLI's own help text, so the two never drift.
// Run: node scripts/gen-cli-docs.mjs   (Node runs the .ts import directly)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OVERVIEW, COMMAND_HELP, EXIT_CODES } from "../packages/cli/src/help.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fence = (text) => ["```text", text.trimEnd(), "```"];

// Commands that share one help text (run and start, the six tools) become one section.
const sections = [];
for (const [command, text] of Object.entries(COMMAND_HELP)) {
  const same = sections.find((s) => s.text === text);
  if (same) same.commands.push(command);
  else sections.push({ commands: [command], text });
}

const out = [
  "# CLI reference",
  "",
  "Generated from `packages/cli/src/help.ts` by `node scripts/gen-cli-docs.mjs`. Do not edit by hand.",
  "",
  "From the repository, run commands as `pnpm tripwire <command>`. The same text is printed by",
  "`tripwire help <command>` and `tripwire <command> --help`.",
  "",
  "## Overview",
  "",
  ...fence(OVERVIEW),
  "",
  "## Commands",
  "",
];
for (const s of sections) {
  out.push(`### ${s.commands.map((c) => `\`${c}\``).join(", ")}`, "", ...fence(s.text), "");
}
out.push("## Exit codes", "", ...fence(EXIT_CODES), "");

mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "docs", "cli.md"), out.join("\n"));
console.log(`docs/cli.md: ${sections.length} sections for ${Object.keys(COMMAND_HELP).length} commands`);
