// Starts the Playwright MCP server for Claude Code mode with Tripwire's safety settings:
// only origins from tripwire.config.ts can be requested, headless, video recording on,
// evidence written under tripwire-runs/. Cross-platform (no `cmd /c` needed on Windows).
// Nothing may be printed to stdout here: it carries the MCP messages.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cfg = (await import(pathToFileURL(join(root, "tripwire.config.ts")).href)).default;
const out = join(root, "tripwire-runs", ".mcp-output");
mkdirSync(join(out, "videos"), { recursive: true });

const origins = cfg.targets.map((t) => new URL(t.url).origin);
const headless = !process.env.TRIPWIRE_HEADED;

// Headless runs use Playwright's lightweight headless shell (what Playwright itself
// uses for headless). Override with TRIPWIRE_CHROMIUM_PATH. Headed runs use full Chromium.
function headlessShell() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? "", "ms-playwright")
      : process.platform === "darwin" ? join(homedir(), "Library", "Caches", "ms-playwright")
      : join(homedir(), ".cache", "ms-playwright"));
  if (!existsSync(base)) return undefined;
  const dir = readdirSync(base).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();
  if (!dir) return undefined;
  const sub = readdirSync(join(base, dir)).find((d) => d.startsWith("chrome-headless-shell"));
  const exe = sub && join(base, dir, sub, process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell");
  return exe && existsSync(exe) ? exe : undefined;
}
const executablePath = process.env.TRIPWIRE_CHROMIUM_PATH || (headless ? headlessShell() : undefined);

// Every connection the browser opens goes through Tripwire's network guard, so workers and service
// workers are held to the allowlist too (the MCP's own origin filter cannot see their WebSockets).
// The guard lives in this process, which stays up exactly as long as the MCP server does.
const { startEgressProxy } = await import(pathToFileURL(join(root, "packages", "core", "src", "tools", "egress.ts")).href);
const guard = await startEgressProxy((url) => origins.includes(new URL(url).origin));

const config = {
  browser: {
    browserName: "chromium",
    isolated: true,
    launchOptions: { ...(executablePath ? { executablePath } : { channel: "chromium" }), headless, proxy: { server: guard.server } },
    contextOptions: { viewport: { width: 1440, height: 900 }, recordVideo: { dir: join(out, "videos"), size: { width: 1440, height: 900 } } },
  },
  outputDir: out,
  network: { allowedOrigins: origins },
  console: { level: "warning" },
};
const file = join(out, "playwright-mcp.json");
writeFileSync(file, JSON.stringify(config, null, 2));

// The pinned copy from node_modules (root devDependency), so nothing is downloaded when Claude Code starts.
let bin;
try { bin = join(dirname(createRequire(join(root, "package.json")).resolve("@playwright/mcp/package.json")), "cli.js"); }
catch { console.error("@playwright/mcp is not installed. Run `pnpm install` in the Tripwire folder."); process.exit(1); }
const child = spawn(process.execPath, [bin, "--config", file, "--caps", "network,storage,devtools,testing"], { stdio: "inherit", cwd: root });
child.on("exit", (code) => process.exit(code ?? 0));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
