// `tripwire doctor`: checks the things a first run trips over, in a few seconds, and says how to
// fix each one. It never spends anything: keys are checked for presence only.
import { accessSync, constants, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { findRoot, loadConfig } from "./config.ts";

export interface Check { name: string; status: "ok" | "warn" | "fail"; detail: string; fix?: string }

const MIN_NODE = [22, 18];

/** Stops a run before it starts when its models cannot answer, so a missing key fails in seconds. */
export async function ensureModels(models: import("@tripwire/core").ModelPlan) {
  const core = await import("@tripwire/core");
  const list = [models.lead, models.strong, models.cheap, models.reviewer].filter(Boolean) as import("@tripwire/core").ModelRef[];
  const issues = await core.preflightModels(list);
  const unpriced = [...new Set(list.filter((m) => m.provider !== "ollama" && !core.PRICES[m.model] && !core.PRICES[m.model.replace(/-\d{8}$/, "")]).map((m) => m.model))];
  if (unpriced.length) process.stderr.write(`Note: no price is known for ${unpriced.join(", ")}, so the dollar budget cannot count ${unpriced.length === 1 ? "it" : "them"}. Step and agent caps still apply.
`);
  if (!issues.length) return;
  throw new Error(`The run was not started: ${issues.length === 1 ? "a model" : "some models"} cannot answer.\n${issues.map((i) => `  ${i.provider}:${i.model}: ${i.problem}. ${i.fix}`).join("\n")}\nCheck everything with \`tripwire doctor\`. Claude Code mode needs no key at all.`);
}

export async function doctor(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, status: Check["status"], detail: string, fix?: string) => checks.push({ name, status, detail, ...(fix ? { fix } : {}) });

  const [maj, min] = process.versions.node.split(".").map(Number);
  const nodeOk = maj > MIN_NODE[0] || (maj === MIN_NODE[0] && min >= MIN_NODE[1]);
  add("Node", nodeOk ? "ok" : "fail", `v${process.versions.node}`, nodeOk ? undefined : `Tripwire needs Node ${MIN_NODE.join(".")} or newer (it runs TypeScript directly). Install a newer Node.`);

  let root: string | undefined;
  let cfg: import("@tripwire/core").TripwireConfig | undefined;
  try { root = findRoot(); } catch { add("Config", "fail", "no tripwire.config.ts here or in a parent folder", "Run `tripwire init --target <your url>` in your project."); }
  if (root) {
    if (existsSync(join(root, ".env"))) { try { process.loadEnvFile(join(root, ".env")); } catch { /* reported by the provider check */ } }
    try { cfg = await loadConfig(root); add("Config", "ok", `${cfg.name ?? "project"}: ${cfg.targets.length} target${cfg.targets.length === 1 ? "" : "s"} on the allowlist`); }
    catch (e) { add("Config", "fail", (e as Error).message.split("\n")[0], "Fix tripwire.config.ts, then run this again."); }
  }

  let core: typeof import("@tripwire/core") | undefined;
  try { core = await import("@tripwire/core"); } catch (e) { add("Install", "fail", `the engine did not load (${(e as Error).message.split("\n")[0]})`, "Run `pnpm bootstrap` in the Tripwire folder."); }

  if (core) {
    try {
      const engines = await core.browserEngines();
      const extra = core.ENGINES.filter((e) => e !== "chromium" && engines[e]);
      add("Browser", engines.chromium ? "ok" : "fail", engines.chromium ? `Chromium is installed${extra.length ? `, plus ${extra.join(" and ")}` : ""}` : "Chromium is not installed", engines.chromium ? undefined : "Run `pnpm bootstrap` (on Linux: `pnpm bootstrap --with-deps`).");
    } catch (e) { add("Browser", "fail", (e as Error).message.split("\n")[0], "Run `pnpm bootstrap`."); }
  }

  if (cfg) {
    for (const t of cfg.targets) {
      if (t.url.includes("*")) { add("Target", "ok", `${t.url} (${t.env}, a pattern, not checked)`); continue; }
      const local = /^(https?:\/\/)(127\.0\.0\.1|localhost|\[::1\])/i.test(t.url);
      try {
        const r = await fetch(t.url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5000) });
        add("Target", "ok", `${t.url} (${t.env}) answers ${r.status}`);
      } catch {
        const start = cfg.local?.start;
        const port = Number(new URL(t.url).port);
        if (local && cfg.local?.prPorts?.includes(port)) { add("Target", "ok", `${t.url} (${t.env}) is a PR build port, only up during PR runs`); continue; }
        add("Target", "warn", `${t.url} (${t.env}) is not answering`, local ? `Start your app${start ? ` (\`${start}\`)` : ""}. Tripwire can also start it for you when local.start is set.` : "Check the URL and your network.");
      }
    }
  }

  if (core && cfg) {
    try {
      const plan = core.resolveModels(cfg);
      const refs = [plan.lead, plan.strong, plan.cheap, plan.reviewer].filter(Boolean);
      const issues = await core.preflightModels(refs);
      const names = [...new Set(refs.map((m) => `${m.provider}:${m.model}`))].join(", ");
      const unpriced = [...new Set(refs.filter((m) => m.provider !== "ollama" && !core.PRICES[m.model] && !core.PRICES[m.model.replace(/-\d{8}$/, "")]).map((m) => m.model))];
      if (!issues.length && unpriced.length) add("Models", "warn", `App mode will use ${names}, but Tripwire has no price for ${unpriced.join(", ")}`, "Their cost shows as \"not priced\" and the dollar budget cannot stop them. Watch the token count, or pick priced models in tripwire.config.ts (models).");
      else if (!issues.length) add("Models", "ok", `App mode will use ${names}`);
      else add("Models", "warn", `App mode cannot run yet: ${[...new Set(issues.map((i) => i.problem))].join("; ")}`, `${[...new Set(issues.map((i) => i.fix))].join(" ")} Claude Code mode needs none of this.`);
      add("Team", "ok", `${core.rolesLine(plan)}${[...new Set(refs.map((m) => m.provider))].map((p) => ` · ${p} via ${core.providerVia(p)}`).join("")}`);
    } catch (e) { add("Models", "fail", (e as Error).message.split("\n")[0], "Fix `models` in tripwire.config.ts."); }
  }

  if (root) {
    try { accessSync(root, constants.W_OK); add("Run folder", "ok", `runs and evidence go to ${join(root, "tripwire-runs")}`); }
    catch { add("Run folder", "fail", `${root} is not writable`, "Run Tripwire from a folder you can write to."); }
    const web = resolve(import.meta.dirname, "..", "..", "web");
    if (existsSync(join(web, "package.json"))) {
      const ready = existsSync(join(web, "generated", "prisma"));
      add("Dashboard", ready ? "ok" : "fail", ready ? "ready: `pnpm dashboard`, then open http://127.0.0.1:4700" : "its database client has not been generated", ready ? undefined : "Run `pnpm install` in the Tripwire folder.");
    }
  }
  return checks;
}

export function printChecks(checks: Check[]): string {
  const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" } as const;
  const lines = checks.flatMap((c) => [`${mark[c.status]}  ${c.name.padEnd(11)} ${c.detail}`, ...(c.fix ? [`      ${" ".repeat(11)} ${c.fix}`] : [])]);
  const fails = checks.filter((c) => c.status === "fail").length, warns = checks.filter((c) => c.status === "warn").length;
  lines.push("", fails ? `${fails} thing${fails === 1 ? "" : "s"} to fix before Tripwire can run.` : warns ? "Good to go, with the notes above." : "All good. Try `tripwire run --kind smoke`, or say \"Tripwire, test <url>\" in Claude Code.");
  return lines.join("\n");
}
