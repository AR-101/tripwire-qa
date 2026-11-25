// The starter project: a tripwire.config.ts with one target, and the .gitignore lines that keep
// run folders and keys on this computer. Shared by `tripwire init` and the connector's setup tool.
// Nothing here ever overwrites a config that is already there.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export const STARTER_GITIGNORE = ["tripwire-runs/", "evidence/", ".tripwire/", ".env", ".env.*", "!.env.example"];
export type StarterEnv = "staging" | "preview" | "production";

/** Parses a target into its origin, or says in plain words why it cannot be one. */
export function targetOrigin(target: string): { origin: string; local: boolean } {
  let u: URL;
  try { u = new URL(target); } catch { throw new Error(`The address must be a full URL like http://localhost:3000 (got "${target}").`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error(`The address must be http or https (got ${u.protocol}).`);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  return { origin: u.origin, local };
}

export function starterConfig(o: { name: string; origin: string; env: StarterEnv }): string {
  return `// Tripwire project config. Both modes read this file, and nothing in it is secret.
// Only the targets listed here can ever be opened or called.
export default {
  name: ${JSON.stringify(o.name)},
  targets: [
    { url: ${JSON.stringify(o.origin)}, env: ${JSON.stringify(o.env)} },
  ],
  // Test accounts only, never real users. Keep them out of this file: put a JSON list in
  // TRIPWIRE_TEST_ACCOUNTS in .env, like [{"role":"Test User A","email":"...","password":"..."}].
  testAccounts: "env:TRIPWIRE_TEST_ACCOUNTS",
  // The flows a release cannot ship without. The Lead plans around them.
  criticalFlows: ["sign up", "log in"],
  budgetUsd: 2,
  rateLimitPerSecond: 5,
  // Bugs to Jira (JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN go in .env):
  // jira: { project: "QA" },
};
`;
}

export interface StarterResult { file: string; origin: string; name: string; configWritten: boolean; gitignoreAdded: string[] }

/** Writes the starter config (only if there is none) and adds the missing .gitignore lines. */
export function writeStarter(dir: string, o: { name?: string; target: string; env?: StarterEnv }): StarterResult {
  const { origin } = targetOrigin(o.target);
  const name = (o.name ?? basename(dir)).replace(/[\r\n]/g, " ").trim() || "My product";
  const file = join(dir, "tripwire.config.ts");
  const configWritten = !existsSync(file);
  if (configWritten) writeFileSync(file, starterConfig({ name, origin, env: o.env ?? "staging" }));
  const gi = join(dir, ".gitignore");
  const before = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  const have = before.split(/\r?\n/).map((l) => l.trim());
  const gitignoreAdded = STARTER_GITIGNORE.filter((l) => !have.includes(l));
  if (gitignoreAdded.length) {
    appendFileSync(gi, `${before && !before.endsWith("\n") ? "\n" : ""}${before ? "\n" : ""}# Tripwire QA: run folders, evidence, local dashboard state and keys stay on this computer\n${gitignoreAdded.join("\n")}\n`);
  }
  return { file, origin, name, configWritten, gitignoreAdded };
}
