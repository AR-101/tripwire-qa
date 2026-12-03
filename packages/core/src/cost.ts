// Tokens and estimated cost per agent and per run, with the run budget cap.
// The Lead stops spawning at 85% of the budget; every agent stops at 100%.
import type { ProviderId, Usage } from "./llm/types.ts";
import { costOf, type Price } from "./llm/pricing.ts";

/** Calls, tokens and cost one agent ran on one model ("google:gemini-3.5-flash"). */
export interface ModelShare { calls: number; tokens: number; costUsd: number | null }
export interface AgentCost { agentId: string; calls: number; usage: Usage; costUsd: number; unpriced: string[]; byModel?: Record<string, ModelShare> }

export class CostTracker {
  readonly budgetUsd?: number;
  readonly budgetTokens?: number;
  private agents = new Map<string, AgentCost>();
  private overrides: Record<string, Price>;
  onChange?: (snapshot: ReturnType<CostTracker["snapshot"]>) => void;

  constructor(opts: { budgetUsd?: number; budgetTokens?: number; prices?: Record<string, Price> } = {}) {
    this.budgetUsd = opts.budgetUsd;
    this.budgetTokens = opts.budgetTokens;
    this.overrides = opts.prices ?? {};
  }

  add(agentId: string, provider: ProviderId, model: string, u: Usage) {
    const a = this.agents.get(agentId) ?? { agentId, calls: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, unpriced: [] };
    a.calls++;
    for (const k of Object.keys(u) as (keyof Usage)[]) a.usage[k] += u[k];
    const c = costOf(provider, model, u, this.overrides);
    if (c === null) { if (!a.unpriced.includes(model)) a.unpriced.push(model); } else a.costUsd += c;
    const key = `${provider}:${model}`;
    const share = (a.byModel ??= {})[key] ?? { calls: 0, tokens: 0, costUsd: 0 };
    share.calls++;
    share.tokens += u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    share.costUsd = c === null || share.costUsd === null ? null : share.costUsd + c;
    a.byModel[key] = share;
    this.agents.set(agentId, a);
    this.onChange?.(this.snapshot());
  }

  get totalUsd() { let s = 0; for (const a of this.agents.values()) s += a.costUsd; return s; }
  get totalTokens() { let s = 0; for (const a of this.agents.values()) s += a.usage.inputTokens + a.usage.outputTokens + a.usage.cacheReadTokens + a.usage.cacheWriteTokens; return s; }

  /** Share of the budget used, 0..1+ (the larger of the USD and token measures). */
  get used(): number {
    const parts = [this.budgetUsd ? this.totalUsd / this.budgetUsd : 0, this.budgetTokens ? this.totalTokens / this.budgetTokens : 0];
    return Math.max(...parts);
  }
  get stopSpawning() { return this.used >= 0.85; }
  get exhausted() { return this.used >= 1; }

  snapshot() {
    return {
      totalUsd: Number(this.totalUsd.toFixed(4)),
      totalTokens: this.totalTokens,
      budgetUsd: this.budgetUsd,
      budgetUsedPct: Math.round(this.used * 100),
      agents: [...this.agents.values()].map((a) => ({ ...a, costUsd: Number(a.costUsd.toFixed(4)) })),
    };
  }
}
