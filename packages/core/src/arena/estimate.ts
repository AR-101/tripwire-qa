// What a crowd or an arena will cost, said before anything is spent.
// A range, not a promise: it uses the price table and typical call sizes measured on real runs.
import { PRICES } from "../llm/pricing.ts";
import type { ProviderId } from "../llm/types.ts";

export interface EstimateInput { agents: number; callsPerAgent: number; provider: ProviderId; model: string; inputTokensPerCall?: number; outputTokensPerCall?: number }
export interface Estimate { agents: number; calls: number; usdLow: number | null; usdHigh: number | null; unpriced: string[]; note: string }

/** Typical sizes: a tester call re-reads its playbook and history from cache and writes a short tool call. */
const TYPICAL = { input: 24_000, output: 350, cachedShare: 0.9 };

export function estimate(parts: EstimateInput[]): Estimate {
  let agents = 0, calls = 0, low = 0, high = 0;
  const unpriced = new Set<string>();
  let local = true;
  for (const p of parts) {
    agents += p.agents;
    const c = p.agents * p.callsPerAgent;
    calls += c;
    if (p.provider === "ollama") continue;
    local = false;
    const price = PRICES[p.model] ?? PRICES[p.model.replace(/-\d{8}$/, "")];
    if (!price) { unpriced.add(p.model); continue; }
    const input = p.inputTokensPerCall ?? TYPICAL.input, output = p.outputTokensPerCall ?? TYPICAL.output;
    const cached = price.cacheRead ?? price.input;
    const perCall = (input * (1 - TYPICAL.cachedShare) * price.input + input * TYPICAL.cachedShare * cached + output * price.output) / 1_000_000;
    low += c * perCall * 0.5;
    high += c * perCall * 1.8;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  if (unpriced.size) return { agents, calls, usdLow: null, usdHigh: null, unpriced: [...unpriced], note: `No price is known for ${[...unpriced].join(", ")}, so there is no dollar estimate and the dollar budget cannot stop it.` };
  if (local) return { agents, calls, usdLow: 0, usdHigh: 0, unpriced: [], note: "Local models: no bill, but expect it to take a while." };
  return { agents, calls, usdLow: round(low), usdHigh: round(high), unpriced: [], note: "An estimate from typical call sizes. The budget cap is what actually stops a run." };
}

export function estimateLine(e: Estimate): string {
  const money = e.usdLow === null ? "cost unknown" : e.usdHigh === 0 ? "$0" : `about $${e.usdLow.toFixed(2)} to $${(e.usdHigh ?? 0).toFixed(2)}`;
  return `${e.agents} agent${e.agents === 1 ? "" : "s"}, about ${e.calls} model calls, ${money}. ${e.note}`;
}
