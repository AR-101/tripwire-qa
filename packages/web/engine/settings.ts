// Settings: API keys (encrypted), Ollama URL, default models per role, run defaults.
// Keys entered here take priority over .env; removing one falls back to .env again.
// The engine reads keys from process.env when it creates a provider, so this module
// keeps process.env in step with the database. Values never leave the server.
import { z } from "zod";
import { DEFAULT_MODELS, PROVIDERS, configuredProviders, parseModel, type ProviderId } from "@tripwire/core";
import { db } from "./db.ts";
import { decrypt, encrypt } from "./secrets.ts";
import { HttpError } from "./paths.ts";

export const KEY_ENV: Record<Exclude<ProviderId, "ollama">, string[]> = {
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GOOGLE_API_KEY", "GEMINI_API_KEY"],
  xai: ["XAI_API_KEY"],
  openai: ["OPENAI_API_KEY"],
};
type KeyProvider = keyof typeof KEY_ENV;
const KEY_PROVIDERS = Object.keys(KEY_ENV) as KeyProvider[];
const DEFAULT_OLLAMA = "http://127.0.0.1:11434";

/** What .env (or the shell) provided before any Settings override, so a removed key can fall back. */
let snapshot: Record<string, string | undefined> | undefined;
function base() {
  if (!snapshot) {
    snapshot = {};
    for (const names of [...Object.values(KEY_ENV), ["OLLAMA_URL"]]) for (const n of names) snapshot[n] = process.env[n];
  }
  return snapshot;
}

const keySetting = (p: KeyProvider) => `key.${p}`;

export const ModelDefaults = z.object({
  lead: z.string().optional(), strong: z.string().optional(), cheap: z.string().optional(),
  reviewer: z.string().optional(), fallback: z.string().optional(),
}).refine((m) => Object.values(m).every((v) => !v || (() => { try { parseModel(v); return true; } catch { return false; } })()), { message: "models are written provider:model, for example anthropic:claude-haiku-5-5" });

export const RunDefaults = z.object({
  budgetUsd: z.number().min(0.05).max(100).default(2),
  concurrency: z.number().int().min(1).max(8).default(4),
  maxAgents: z.number().int().min(1).max(40).default(25),
  rateLimitPerSecond: z.number().int().min(1).max(50).default(5),
  /** Browsers a new run starts with. */
  browsers: z.array(z.enum(["chromium", "firefox", "webkit"])).min(1).default(["chromium"]),
  /** Challenge round for new runs: "project" leaves it to each project's own setting. */
  challenge: z.enum(["project", "serious", "all", "off"]).default("project"),
});

async function getRaw(key: string) {
  return db().setting.findUnique({ where: { key } });
}
async function put(key: string, value: unknown, secret = false) {
  const v = secret ? encrypt(String(value)) : JSON.stringify(value);
  await db().setting.upsert({ where: { key }, create: { key, value: v, secret }, update: { value: v, secret } });
}

export async function getJson<T>(key: string, fallback: T): Promise<T> {
  const row = await getRaw(key);
  if (!row || row.secret) return fallback;
  try { return JSON.parse(row.value) as T; } catch { return fallback; }
}

/** Puts saved keys (or the .env values) into process.env for the engine. */
export async function applyToEnv() {
  for (const p of KEY_PROVIDERS) {
    const row = await getRaw(keySetting(p));
    let saved: string | undefined;
    if (row) { try { saved = decrypt(row.value); } catch { saved = undefined; } }
    for (const n of KEY_ENV[p]) {
      const v = saved ?? base()[n];
      if (v) process.env[n] = v; else delete process.env[n];
    }
  }
  const url = await getJson<string | null>("ollama.url", null);
  const ollama = url ?? base().OLLAMA_URL;
  if (ollama) process.env.OLLAMA_URL = ollama; else delete process.env.OLLAMA_URL;
}

export async function setKey(provider: string, value: string | null) {
  if (!KEY_PROVIDERS.includes(provider as KeyProvider)) throw new HttpError(400, `unknown provider ${provider}`);
  if (value === null) await db().setting.deleteMany({ where: { key: keySetting(provider as KeyProvider) } });
  else {
    const v = value.trim();
    if (v.length < 8 || v.length > 400 || /\s/.test(v)) throw new HttpError(400, "that does not look like an API key");
    await put(keySetting(provider as KeyProvider), v, true);
  }
  await applyToEnv();
}

export async function setOllamaUrl(url: string | null) {
  if (url !== null) {
    let u: URL;
    try { u = new URL(url); } catch { throw new HttpError(400, "Ollama URL must be a full URL, for example http://127.0.0.1:11434"); }
    if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, "Ollama URL must start with http:// or https://");
    await put("ollama.url", u.origin);
  } else await db().setting.deleteMany({ where: { key: "ollama.url" } });
  await applyToEnv();
}

export const ollamaUrl = () => (process.env.OLLAMA_URL ?? DEFAULT_OLLAMA).replace(/\/$/, "");

/** Models pulled into the local Ollama, or why it could not be reached. */
export async function ollamaModels(): Promise<{ reachable: boolean; url: string; models: string[]; error?: string }> {
  const url = ollamaUrl();
  try {
    const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return { reachable: false, url, models: [], error: `Ollama answered ${r.status}` };
    const j = (await r.json()) as { models?: { name: string }[] };
    return { reachable: true, url, models: (j.models ?? []).map((m) => m.name).sort() };
  } catch {
    return { reachable: false, url, models: [], error: `Ollama is not running at ${url}. Install it from ollama.com, then run: ollama pull ${DEFAULT_MODELS.ollama.cheap}` };
  }
}

/** Safe view for the browser: which keys are set and where from, never the values. */
export async function view() {
  const keys: Record<string, { set: boolean; source: "settings" | "env" | null }> = {};
  for (const p of KEY_PROVIDERS) {
    const saved = await getRaw(keySetting(p));
    const env = KEY_ENV[p].some((n) => base()[n]);
    keys[p] = { set: !!saved || env, source: saved ? "settings" : env ? "env" : null };
  }
  return {
    keys,
    ollamaUrl: ollamaUrl(),
    ollamaUrlSource: (await getRaw("ollama.url")) ? "settings" : base().OLLAMA_URL ? "env" : "default",
    models: await getJson("models.defaults", {} as z.infer<typeof ModelDefaults>),
    runDefaults: RunDefaults.parse(await getJson("run.defaults", {})),
    providers: PROVIDERS.map((id) => ({ id, configured: configuredProviders().includes(id), defaults: DEFAULT_MODELS[id] })),
  };
}

export async function setModelDefaults(v: unknown) {
  const m = ModelDefaults.parse(v);
  await put("models.defaults", Object.fromEntries(Object.entries(m).filter(([, x]) => x)));
}
export async function setRunDefaults(v: unknown) {
  await put("run.defaults", RunDefaults.parse(v));
}
