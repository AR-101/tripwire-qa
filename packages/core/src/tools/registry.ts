// Tool layer plumbing: tool definitions, the per-agent context, and the executor that
// validates input, applies the vault, enforces the kill switch and logs every call.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ZodType, z } from "zod";
import type { TripwireConfig } from "../config.ts";
import type { Guard, KillSwitch, RateLimiter, Vault } from "../safety.ts";
import type { ToolDefinition } from "../llm/types.ts";
import type { BrowserSession } from "./browser.ts";

export interface ToolContext {
  agentId: string;
  root: string;           // project root (tripwire.config.ts lives here)
  runDir: string;         // tripwire-runs/<id>
  cfg: TripwireConfig;
  guard: Guard;
  vault: Vault;
  rate: RateLimiter;
  kill: KillSwitch;
  /** The agent's own browser (created lazily by browser.open). */
  browser: BrowserSession;
  /** The run's cost tracker, for tools that call a model themselves (lang.check). */
  cost?: import("../cost.ts").CostTracker;
  /** The language judge for lang.check: undefined picks Gemini when it is set up; null turns it off (tests). */
  langJudge?: import("../llm/types.ts").LLMProvider | null;
  /** Tests only: stands in for REA's MCP server (tools/rea.ts starts the real one per run). */
  rea?: { call(tool: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string; structured?: unknown; raw: unknown }> };
}

export interface Tool<S extends ZodType = ZodType> {
  name: string;
  description: string;
  schema: S;
  run(input: z.infer<S>, ctx: ToolContext): Promise<unknown>;
}

export const defineTool = <S extends ZodType>(t: Tool<S>): Tool => t as unknown as Tool;

/** What the model sees for each tool. */
export const toDefinitions = (tools: Tool[]): ToolDefinition[] => tools.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));

export interface StepLog {
  at: string; agentId: string; tool: string; input: unknown; ok: boolean; output: string; ms: number;
}

const MAX_OUTPUT = 12_000;

export function logStep(runDir: string, step: StepLog) {
  mkdirSync(runDir, { recursive: true });
  appendFileSync(join(runDir, "steps.jsonl"), JSON.stringify(step) + "\n");
}

/**
 * Runs one tool call. Never throws for tool failures: errors (including BLOCKED)
 * come back as text so the agent can adapt. Only a killed run throws.
 */
export async function executeTool(tools: Tool[], name: string, rawInput: unknown, ctx: ToolContext, onStep?: (s: StepLog) => void) {
  ctx.kill.check();
  const t0 = performance.now();
  const tool = tools.find((t) => t.name === name);
  let ok = false;
  let output: string;
  if (!tool) {
    output = `ERROR: unknown tool "${name}". Available: ${tools.map((t) => t.name).join(", ")}`;
  } else {
    const parsed = tool.schema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      output = `ERROR: invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`;
    } else {
      try {
        let result = await tool.run(ctx.vault.fill(parsed.data), ctx);
        // Dialogs the action opened (confirm, alert, prompt) are always reported, so the agent knows what the page asked.
        const dialogs = ctx.browser?.takeDialogNotes?.() ?? [];
        if (dialogs.length) {
          if (result && typeof result === "object" && !Array.isArray(result)) result = { ...result, dialogs };
          else result = `${typeof result === "string" ? result : JSON.stringify(result, null, 1)}\n\n${dialogs.join("\n")}`;
        }
        output = typeof result === "string" ? result : JSON.stringify(result, null, 1);
        ok = true;
      } catch (e) {
        if (ctx.kill.killed) throw e;
        output = `ERROR: ${(e as Error).message}`;
        const dialogs = ctx.browser?.takeDialogNotes?.() ?? [];
        if (dialogs.length) output += `\n\n${dialogs.join("\n")}`;
      }
    }
  }
  output = ctx.vault.redact(output);
  if (output.length > MAX_OUTPUT) output = output.slice(0, MAX_OUTPUT) + `\n…(truncated ${output.length - MAX_OUTPUT} chars)`;
  const step: StepLog = { at: new Date().toISOString(), agentId: ctx.agentId, tool: name, input: JSON.parse(ctx.vault.redact(JSON.stringify(rawInput ?? {}))), ok, output, ms: Math.round(performance.now() - t0) };
  logStep(ctx.runDir, step);
  onStep?.(step);
  return { ok, output };
}
