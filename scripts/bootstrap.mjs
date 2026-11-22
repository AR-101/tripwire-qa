// One-time setup after `pnpm install`: downloads the Chromium builds Tripwire drives.
// Two builds, because the engine and the Claude Code mode browser server pin different Playwright versions.
// On Linux, add the system libraries too: `pnpm bootstrap --with-deps` (asks for sudo).
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const extra = process.argv.slice(2).filter((a) => a === "--with-deps");
const from = (pkgJson) => createRequire(join(root, pkgJson));

function install(label, require) {
  let cli;
  try { cli = join(dirname(require.resolve("playwright/package.json")), "cli.js"); }
  catch { console.error(`${label}: Playwright is not installed. Run \`pnpm install\` first.`); process.exit(1); }
  console.log(`\n${label}: installing Chromium`);
  const r = spawnSync(process.execPath, [cli, "install", ...extra, "chromium"], { stdio: "inherit", cwd: root });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

install("Tripwire engine", from("packages/core/package.json"));
install("Claude Code mode browser", createRequire(from("package.json").resolve("@playwright/mcp/package.json")));
console.log("\nReady. Next: `pnpm demo` in one terminal, then `pnpm tripwire doctor`.");
