// Agent runner: one agent = system prompt (shared rules + playbook) + allowed tools
// + output schema + step budget. Loops model -> tools -> model until the agent submits
// its result, runs out of steps or budget, or the kill switch fires.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z, type ZodType } from "zod";
import type { TripwireConfig } from "./config.ts";
import { newRun } from "./board.ts";
import { CostTracker } from "./cost.ts";
import { Guard, KillSwitch, RateLimiter, Vault } from "./safety.ts";
import { extractJson } from "./llm/schema.ts";
import type { LLMProvider, Message, ToolResult } from "./llm/types.ts";
import { BrowserSession } from "./tools/browser.ts";
import { executeTool, toDefinitions, type StepLog, type Tool, type ToolContext } from "./tools/registry.ts";

// ---------- run ----------

export interface RunHandle {
  id: string;
  dir: string;
  root: string;
  cfg: TripwireConfig;
  guard: Guard;
  vault: Vault;
  rate: RateLimiter;
  kill: KillSwitch;
  cost: CostTracker;
}

/** Starts an App-mode run. Uses the same run-folder layout as Claude Code mode. */
export function startRun(root: string, cfg: TripwireConfig, meta: Record<string, unknown> = {}, budget?: { usd?: number; tokens?: number }, existingDir?: string): RunHandle {
  let dir: string;
  if (existingDir) {
    // A PR run's folder is made before the team starts (the builds log into it); add the team's fields.
    dir = existingDir;
    const file = join(dir, "run.json");
    const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    writeFileSync(file, JSON.stringify({ ...prev, project: cfg.name, mode: "app", ...meta, status: "running" }, null, 2));
  } else dir = newRun(root, { project: cfg.name, mode: "app", ...meta });
  const kill = new KillSwitch();
  return {
    id: dir.split(/[\\/]/).pop()!, dir, root, cfg,
    guard: new Guard(cfg), vault: Vault.fromConfig(cfg), rate: new RateLimiter(), kill,
    cost: new CostTracker({ budgetUsd: budget?.usd ?? cfg.budgetUsd, budgetTokens: budget?.tokens }),
  };
}

export function agentContext(run: RunHandle, agentId: string): ToolContext {
  return {
    agentId, root: run.root, runDir: run.dir, cfg: run.cfg, guard: run.guard, vault: run.vault, rate: run.rate, kill: run.kill, cost: run.cost,
    browser: new BrowserSession({ agentId, runDir: run.dir, guard: run.guard, rate: run.rate, kill: run.kill }),
  };
}

/** The playbooks that ship with Tripwire (the repo's playbooks/ folder). */
export const BUNDLED_PLAYBOOKS = join(import.meta.dirname, "..", "..", "..", "playbooks");

/** shared rules + tool guide + bug format + the agent's playbook, in a stable order so it caches. */
export function buildSystem(root: string, playbook: string, extra = "") {
  // A project's own playbooks/ wins. A project without one (made with `tripwire init`) uses the playbooks Tripwire ships with.
  const read = (n: string) => {
    for (const dir of [join(root, "playbooks"), BUNDLED_PLAYBOOKS]) {
      const f = join(dir, `${n}.md`);
      if (existsSync(f)) return readFileSync(f, "utf8");
    }
    return "";
  };
  const custom = join(root, "playbooks", "custom", `${playbook}.md`);
  const own = existsSync(custom) ? readFileSync(custom, "utf8") : read(playbook);
  if (!own) throw new Error(`playbook "${playbook}" not found in playbooks/`);
  return [read("_shared-rules"), read("bug-report-format"), own, extra].filter(Boolean).join("\n\n---\n\n");
}

// ---------- agent ----------

export type AgentStatus = "done" | "out_of_steps" | "budget" | "stopped" | "refused" | "failed";

export type AgentEvent =
  | { type: "status"; agentId: string; status: "running" | AgentStatus; detail?: string }
  | { type: "llm"; agentId: string; provider: string; model: string; inputTokens: number; outputTokens: number; costUsd: number; text?: string; calls?: string[] }
  | { type: "tool"; agentId: string; step: StepLog };

export interface AgentSpec<S extends ZodType = ZodType> {
  id: string;
  system: string;
  task: string;                  // the Lead's assignment: scope + success criteria
  model: LLMProvider;            // usually a ModelRouter (primary + fallback)
  tools: Tool[];
  stepBudget: number;            // tool calls
  outputSchema?: S;
  maxTokens?: number;
  temperature?: number;
  onEvent?: (e: AgentEvent) => void;
  /** Name of the finishing tool (default submit_result; the Lead uses run.compile). */
  submitName?: string;
  submitDescription?: string;
  /** Messages for this agent (hints from the Lead, results of agents it waits on); drained every turn. */
  inbox?: () => string[];
  /** Stops this one agent (the Lead's agent.stop); the run's kill switch stops all. */
  shouldStop?: () => string | undefined;
  /** Context the agent is given instead of a fresh one (the team reuses contexts). */
  context?: ToolContext;
}

export interface AgentResult<T = unknown> {
  agentId: string;
  status: AgentStatus;
  output?: T;
  text: string;
  stepsUsed: number;
  turns: number;
  error?: string;
  messages: Message[];
}

export async function runAgent<S extends ZodType>(run: RunHandle, spec: AgentSpec<S>): Promise<AgentResult<z.infer<S>>> {
  const SUBMIT = spec.submitName ?? "submit_result";
  const ctx = spec.context ?? agentContext(run, spec.id);
  const emit = (e: AgentEvent) => { try { spec.onEvent?.(e); } catch {} };
  const submitTool = spec.outputSchema
    ? [{ name: SUBMIT, description: spec.submitDescription ?? "Finish your work: submit your final output. Call this exactly once, when you are done or out of useful steps.", schema: spec.outputSchema as ZodType }]
    : [];
  const definitions = [...toDefinitions(spec.tools), ...submitTool];
  const messages: Message[] = [{ role: "user", content: `${spec.task}\n\nYou have ${spec.stepBudget} tool calls.${spec.outputSchema ? ` When finished, call ${SUBMIT} with your output.` : ""}` }];
  let steps = 0;
  let turns = 0;
  let lastText = "";
  const result = (status: AgentStatus, extra: Partial<AgentResult> = {}): AgentResult<z.infer<S>> => {
    emit({ type: "status", agentId: spec.id, status, detail: extra.error });
    return { agentId: spec.id, status, text: lastText, stepsUsed: steps, turns, messages, ...extra } as AgentResult<z.infer<S>>;
  };

  emit({ type: "status", agentId: spec.id, status: "running" });
  try {
    while (turns < spec.stepBudget * 2 + 4) {
      if (run.kill.killed) return result("stopped", { error: run.kill.reason });
      const stopReason = spec.shouldStop?.();
      if (stopReason) return result("stopped", { error: stopReason });
      if (run.cost.exhausted) return result("budget", { error: "run budget used up" });
      const mail = spec.inbox?.() ?? [];
      if (mail.length) {
        const note = "Messages for you:\n" + mail.map((m) => `- ${m}`).join("\n");
        const last = messages.at(-1);
        if (last?.role === "user") last.content += "\n\n" + note; else messages.push({ role: "user", content: note });
      }
      turns++;
      const res = await spec.model.chat({
        system: spec.system, messages, tools: definitions, cacheSystem: true,
        maxTokens: spec.maxTokens, temperature: spec.temperature, signal: run.kill.signal,
      });
      run.cost.add(spec.id, res.provider, res.model, res.usage);
      const snap = run.cost.snapshot().agents.find((a) => a.agentId === spec.id);
      emit({ type: "llm", agentId: spec.id, provider: res.provider, model: res.model, inputTokens: res.usage.inputTokens + res.usage.cacheReadTokens, outputTokens: res.usage.outputTokens, costUsd: snap?.costUsd ?? 0, text: res.text.slice(0, 400) || undefined, calls: res.toolCalls.length ? res.toolCalls.map((c) => c.name) : undefined });
      if (res.text) lastText = res.text;
      messages.push({ role: "assistant", text: res.text || undefined, toolCalls: res.toolCalls.length ? res.toolCalls : undefined, native: { provider: res.provider, model: res.model, data: res.native } });

      if (res.stopReason === "refusal") return result("refused", { error: "the model declined this request" });

      if (!res.toolCalls.length) {
        if (!spec.outputSchema) return result("done");
        try {
          const parsed = spec.outputSchema.safeParse(extractJson(res.text));
          if (parsed.success) return result("done", { output: parsed.data });
        } catch {}
        messages.push({ role: "user", content: res.stopReason === "max_tokens" ? "Continue." : `Call ${SUBMIT} with your final output in the required shape.` });
        continue;
      }

      const results: ToolResult[] = [];
      let submitted: unknown;
      for (const call of res.toolCalls) {
        if (call.name === SUBMIT && spec.outputSchema) {
          const parsed = spec.outputSchema.safeParse(call.input);
          if (parsed.success) { submitted = parsed.data; results.push({ callId: call.id, name: call.name, content: "received" }); }
          else results.push({ callId: call.id, name: call.name, isError: true, content: `Output does not match the schema: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}. Fix it and call ${SUBMIT} again.` });
          continue;
        }
        if (steps >= spec.stepBudget) {
          results.push({ callId: call.id, name: call.name, isError: true, content: `Step budget used up. Call ${SUBMIT} now with what you have.` });
          continue;
        }
        steps++;
        const r = await executeTool(spec.tools, call.name, call.input, ctx, (step) => emit({ type: "tool", agentId: spec.id, step }));
        results.push({ callId: call.id, name: call.name, content: r.output, isError: !r.ok });
      }
      messages.push({ role: "tool", results });
      if (submitted !== undefined) return result("done", { output: submitted });
      if (steps >= spec.stepBudget && res.toolCalls.every((c) => c.name !== SUBMIT) && !spec.outputSchema) return result("out_of_steps");
    }
    return result("out_of_steps");
  } catch (e) {
    if (run.kill.killed) return result("stopped", { error: run.kill.reason });
    return result("failed", { error: (e as Error).message });
  } finally {
    await ctx.browser.close();
  }
}
