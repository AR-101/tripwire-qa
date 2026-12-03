// Generates .claude/agents/tripwire-*.md (Claude Code mode sub-agents) from /playbooks,
// so both modes run on the same testing knowledge. Run after editing a playbook:
//   pnpm sync-agents
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pb = (n) => readFileSync(join(root, "playbooks", `${n}.md`), "utf8").trim();
const outDir = join(root, ".claude", "agents");
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (f.startsWith("tripwire-")) rmSync(join(outDir, f));

const BROWSER = [
  "browser_navigate", "browser_navigate_back", "browser_snapshot", "browser_click", "browser_type",
  "browser_fill_form", "browser_select_option", "browser_hover", "browser_press_key", "browser_wait_for",
  "browser_take_screenshot", "browser_console_messages", "browser_network_requests", "browser_network_request",
  "browser_resize", "browser_tabs", "browser_handle_dialog", "browser_evaluate", "browser_close",
  "browser_network_state_set", "browser_cookie_list", "browser_cookie_clear", "browser_storage_state",
  "browser_start_video", "browser_stop_video", "browser_start_tracing", "browser_stop_tracing",
  "browser_verify_element_visible", "browser_verify_text_visible",
].map((t) => `mcp__playwright__${t}`);
const FILES = ["Bash", "Read", "Write", "Glob"];

// tier: "strong" runs on the session's model, "cheap" on Haiku (spec section 6).
const AGENTS = {
  recon: { tier: "strong", tools: null, files: true },           // null = inherit all (needs REA's MCP tools)
  "change-impact": { tier: "strong", tools: ["Bash", "Read", "Glob", "Grep", "Write"] },
  smoke: { tier: "cheap" },
  functional: { tier: "cheap" },
  regression: { tier: "cheap" },
  "end-to-end": { tier: "cheap" },
  exploratory: { tier: "strong" },
  "usability-accessibility": { tier: "cheap" },
  "cross-browser": { tier: "cheap" },
  api: { tier: "cheap", tools: ["Bash", "Read", "Write", "Glob", ...BROWSER.filter((t) => /network|navigate|snapshot/.test(t))] },
  performance: { tier: "cheap" },
  payments: { tier: "cheap" },
  forms: { tier: "cheap" },
  "security-hygiene": { tier: "cheap" },
  "sinhala-tamil": { tier: "cheap" },
  reviewer: { tier: "strong" },
  skeptic: { tier: "cheap" },
  "crowd-user": { tier: "cheap" },
  report: { tier: "cheap", tools: ["Bash", "Read", "Write", "Glob"] },
};

const MODE_A = `## How to work in Claude Code mode

You are a Tripwire sub-agent started by the Lead. The Lead's message gives you:
the run folder (\`tripwire-runs/<id>\`), your scope, success criteria, step budget,
the target URL and which test account role to use. Get the credentials with
\`pnpm -s tripwire accounts --for-agents\` (they may live in \`.env\`, which you
cannot and must not read). Test accounts only.

- **Browser:** use the Playwright MCP tools (\`mcp__playwright__*\`). The table in
  "Tool Reference" maps Tripwire tool names to them. Only allowlisted origins load;
  anything else is blocked by Tripwire's hook and its network guard.
- **Screenshots:** always pass an explicit filename inside the run folder, for
  example \`tripwire-runs/<id>/evidence/signup-empty-password.png\`.
  Paths in board entries are relative to the run folder (\`evidence/...\`).
- **Video:** call \`browser_start_video\` before reproducing a bug and
  \`browser_stop_video\` after, then run \`pnpm -s tripwire collect\` and use the
  returned \`evidence/...webm\` path.
- **Console and network:** \`browser_console_messages\`, \`browser_network_requests\`
  (then \`browser_network_request\` with the number for headers and body).
- **Viewport:** \`browser_resize\` with width and height. Cross-browser in this mode
  runs Chromium only; note Firefox and WebKit as "Not run (Mode A)".
- **Accessibility:** \`pnpm -s tripwire a11y <url> --viewport WxH\`. To scan a state
  that needs actions first, add \`--do "fill:Email=x;fill:Password=y;click:Log in"\`.
- **Layout at phone size:** \`pnpm -s tripwire layout <url> --viewport 375x812\` (same
  \`--do\` steps). It reports controls a person cannot reach: cut off by a box with
  overflow hidden, off-screen in a fixed bar, or covered. A click that worked does not
  prove a person can tap it, because Playwright scrolls clipped boxes in code.
- **Dialogs:** when a click opens a confirm, alert or prompt, Playwright MCP shows it;
  answer with \`browser_handle_dialog\` (\`accept: true\` to go ahead). On production,
  never accept a confirm or prompt.
- **HTTP:** \`pnpm -s tripwire http GET <url> --header "cookie: sid=..." --save label\`.
  Copy the session cookie from \`browser_cookie_list\` when an endpoint needs login.
- **Offline / slow network:** \`browser_network_state_set\` with \`offline\` or \`online\`.
- **Findings board:** read it first with \`pnpm -s tripwire board list\`. Post with
  \`pnpm -s tripwire board post '<json>'\` (shape in Shared Rules). For long JSON,
  write it to a temp file in the run folder and use \`--file\`. Post observations
  early. To upgrade an observation to a bug, post again with \`"updates": "F-00X"\`.
- **Crowd users only (tripwire-crowd-user):** you are a simulated user, not a tester, so
  the board lines here do not apply to you: file nothing. Close the browser first
  (\`browser_close\`) so you start signed out, then resize it to your persona's viewport. Keep a list of every page address you land on. When you
  finish, give up or run out of patience: save one screenshot to
  \`tripwire-runs/<id>/evidence/<your id>-end.png\`, write your result to a JSON file in
  the run folder and run \`pnpm -s tripwire crowd record --as <your id> --file <file>\`.
  Shape: \`{"ended":"done|gave_up|out_of_patience","text":"your claim or reason","urls":["..."],"steps":12,"evidence":["evidence/<your id>-end.png"]}\`.
  Then close the browser and reply with one line.
- **Challenge round:** a serious bug only counts once it survives an attack. Read a
  challenge with \`pnpm -s tripwire board challenge F-00X\`. The Skeptic attacks with
  \`pnpm -s tripwire board attack --as skeptic-N --file attack.json\`; a Defender answers
  with \`board defend --as <its id> --file answers.json\` (a rebuttal needs fresh
  evidence); the Reviewer judges with \`board judge --as reviewer-N --file verdict.json\`.
  \`pnpm -s tripwire help board\` shows each JSON shape. In this mode these commands
  stand in for findings.attack, findings.defend and findings.judge.
- **Bug files:** Tripwire renders \`tripwire-runs/<id>/bugs/<finding id>.md\` from the board
  when \`pnpm -s tripwire report\` runs, so nobody writes a whole bug file. Testers and the
  Reviewer put fix hints in the finding's \`fixHint\`. The Report agent writes each confirmed
  bug's Fix Guide as a \`bugs/<finding id>.md\` holding only \`### Likely cause\` (when known)
  and \`### Fix guide\` sections; the render keeps both.
- **Never** read the target's source code unless the Lead says the repo is in scope.
  Never read \`demo-target/\` at all; you test the demo through its UI and API only.
- When done, reply to the Lead with your Output schema JSON and nothing else.`;

const shared = pb("_shared-rules");
const tools = pb("_tools");
const bugFormat = pb("bug-report-format");

let count = 0;
for (const [name, a] of Object.entries(AGENTS)) {
  const body = pb(name);
  const mission = (body.split(/^## Mission\s*$/m)[1] || "").split(/^## /m)[0].trim().replace(/\s+/g, " ");
  const firstSentence = mission.split(/(?<=\.)\s/)[0].replace(/"/g, "'");
  const title = body.match(/^# (.+?) Playbook/m)?.[1] ?? name;
  const toolList = a.tools === null ? null : (a.tools ?? [...FILES, ...BROWSER]);
  const fm = [
    "---",
    `name: tripwire-${name}`,
    `description: "Tripwire QA ${title}. ${firstSentence} Started by the Tripwire Lead during a test run."`,
    toolList ? `tools: ${toolList.join(", ")}` : null,
    `model: ${a.tier === "cheap" ? "haiku" : "inherit"}`,
    "color: orange",
    "---",
  ].filter(Boolean).join("\n");
  const doc = `${fm}

<!-- Generated by scripts/sync-agents.mjs from playbooks/${name}.md. Edit the playbook, then run \`pnpm sync-agents\`. -->

${MODE_A}

${shared}

${tools}

${bugFormat}

${body}
`;
  writeFileSync(join(outDir, `tripwire-${name}.md`), doc);
  count++;
}

// Custom agents the Lead saved in playbooks/custom/ become sub-agents too.
const customDir = join(root, "playbooks", "custom");
if (existsSync(customDir)) {
  for (const f of readdirSync(customDir).filter((x) => x.endsWith(".md"))) {
    const name = f.replace(/\.md$/, "");
    const body = readFileSync(join(customDir, f), "utf8").trim();
    writeFileSync(join(outDir, `tripwire-custom-${name}.md`), `---
name: tripwire-custom-${name}
description: "Tripwire QA custom agent written by the Lead (${name}). Started by the Tripwire Lead during a test run."
tools: ${[...FILES, ...BROWSER].join(", ")}
model: haiku
color: yellow
---

${MODE_A}

${shared}

${tools}

${bugFormat}

${body}
`);
    count++;
  }
}
console.log(`Generated ${count} sub-agents in .claude/agents/`);
