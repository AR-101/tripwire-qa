// Starts REA's MCP server (github.com/morluto/rea, npm rea-agents, MIT) for the Recon agent.
// Tripwire depends on the official package and never vendors REA code.
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// The pinned copy from node_modules (root devDependency), so nothing is downloaded when Claude Code starts.
let bin;
try { bin = join(dirname(createRequire(join(root, "package.json")).resolve("rea-agents/package.json")), "scripts", "rea.mjs"); }
catch { console.error("rea-agents is not installed. Run `pnpm install` in the Tripwire folder."); process.exit(1); }
const child = spawn(process.execPath, [bin, "mcp"], {
  stdio: "inherit", cwd: root,
  env: { ...process.env, REA_MCP_OUTPUT_SCHEMA_PROFILE: process.env.REA_MCP_OUTPUT_SCHEMA_PROFILE ?? "off" },
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
