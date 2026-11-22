// Claude Code PreToolUse hook. Runs `tripwire guard` and fails closed: exit 0 lets the tool call
// through, anything else (a block, a crash, missing node_modules, a broken config) exits 2, which
// Claude Code treats as "blocked". No dependencies, so it works before `pnpm install`.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const r = spawnSync(process.execPath, [join(root, "packages", "cli", "bin", "tripwire.mjs"), "guard"], { stdio: ["inherit", "inherit", "pipe"], cwd: process.cwd(), encoding: "utf8" });
if (r.status === 0) process.exit(0);
const said = (r.stderr ?? "").trim();
process.stderr.write(said && /BLOCKED/.test(said) ? `${said}\n` : `BLOCKED by Tripwire: the allowlist guard could not run, so this call was stopped to be safe. Run \`pnpm install\` in the Tripwire folder and check tripwire.config.ts.\n${said.slice(0, 600)}\n`);
process.exit(2);
