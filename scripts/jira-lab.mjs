// A stand-in Jira Cloud for trying ticket push without a real Jira site. Nothing leaves this computer.
//   pnpm demo:jira-lab                 stand-in on http://127.0.0.1:4791 with a project QA
//   pnpm demo:jira-lab --no-priority   its create screen refuses the priority field
// Then, in another terminal:
//   JIRA_SITE=http://127.0.0.1:4791 JIRA_EMAIL=lab@tripwire.test JIRA_API_TOKEN=lab-token pnpm tripwire jira push <runId>
// Every request is logged to .tripwire/fake-jira.jsonl (never the Authorization header).
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { startFakeJira } = await import("../packages/jira/src/fake.ts");
mkdirSync(join(root, ".tripwire"), { recursive: true });
const logFile = join(root, ".tripwire", "fake-jira.jsonl");
const port = Number(process.env.JIRA_LAB_PORT ?? 4791);
const jira = await startFakeJira({ port, email: "lab@tripwire.test", token: "lab-token", logFile, refusePriority: process.argv.includes("--no-priority") });
console.log(`Stand-in Jira on ${jira.url} (project QA, issue types Bug and Task)
Point Tripwire at it:
  JIRA_SITE=${jira.url}
  JIRA_EMAIL=lab@tripwire.test
  JIRA_API_TOKEN=lab-token      (a lab value, not a real token)
  jira.project = "QA" in tripwire.config.ts, or JIRA_PROJECT=QA
See what was filed: ${jira.url}/__state   Requests: .tripwire/fake-jira.jsonl   Ctrl+C stops it.`);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => jira.close().then(() => process.exit(0)));
