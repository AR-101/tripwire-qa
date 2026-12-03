// A few-second check that the models a run will use can be reached, before any agent starts.
// It costs nothing: keys are only checked for presence, and Ollama is asked which models it has.
import type { ProviderId } from "./types.ts";
import { googleIssues } from "./google.ts";

export interface ModelRef { provider: ProviderId; model: string }
export interface PreflightIssue { provider: ProviderId; model: string; problem: string; fix: string }

const KEYS: Record<Exclude<ProviderId, "ollama">, string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"], google: ["GOOGLE_API_KEY", "GEMINI_API_KEY"], xai: ["XAI_API_KEY"], openai: ["OPENAI_API_KEY"],
};

export const ollamaBase = (env = process.env) => (env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");

/** Models Ollama has pulled, or an error string when it does not answer. */
export async function ollamaModels(env = process.env, timeoutMs = 3000): Promise<string[] | string> {
  try {
    const r = await fetch(`${ollamaBase(env)}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return `Ollama answered ${r.status}`;
    const j = (await r.json()) as { models?: { name?: string; model?: string }[] };
    return (j.models ?? []).map((m) => String(m.name ?? m.model ?? "")).filter(Boolean);
  } catch (e) { return (e as Error).name === "TimeoutError" ? "no answer in 3 seconds" : (e as Error).message; }
}

const sameModel = (have: string, want: string) => have === want || have === `${want}:latest` || `${have}:latest` === want;

/** Problems that would stop these models from answering. Empty means good to go. */
export async function preflightModels(models: ModelRef[], env = process.env): Promise<PreflightIssue[]> {
  const issues: PreflightIssue[] = [];
  const seen = new Set<string>();
  let pulled: string[] | string | undefined;
  for (const m of models) {
    const key = `${m.provider}:${m.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (m.provider === "ollama") {
      pulled ??= await ollamaModels(env);
      if (typeof pulled === "string") issues.push({ ...m, problem: `Ollama is not answering at ${ollamaBase(env)} (${pulled})`, fix: "Start Ollama (`ollama serve`), or put a provider key in .env." });
      else if (!pulled.some((p) => sameModel(p, m.model))) issues.push({ ...m, problem: `Ollama does not have the model ${m.model}`, fix: `Run \`ollama pull ${m.model}\`, or pick a model you have in tripwire.config.ts (models).` });
    } else if (m.provider === "google") {
      for (const g of googleIssues(env)) issues.push({ ...m, ...g });
    } else if (!KEYS[m.provider].some((k) => env[k])) {
      issues.push({ ...m, problem: `${KEYS[m.provider][0]} is not set`, fix: `Put ${KEYS[m.provider][0]} in .env, or point models at another provider in tripwire.config.ts.` });
    }
  }
  return issues;
}
