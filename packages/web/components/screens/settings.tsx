"use client";
// Settings: API keys (encrypted on this computer and never shown again), Ollama, default
// models per role, run defaults and the rate limit, and Connections (Jira, MCP servers for
// tickets and summaries, GitHub). Nothing here leaves this computer unless a connection sends it.
import * as React from "react";
import { motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { Bot, Check, Cpu, Database, Gauge, KeyRound, Plug, RefreshCw, Save, Trash2, Undo2 } from "lucide-react";
import type { Settings } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Field, Input, Kbd, Select, Skeleton } from "@/components/ui/primitives";
import { Tip } from "@/components/ui/overlay";
import { SpringButton } from "@/components/motion/spring-button";
import { useToast } from "@/components/motion/toast";
import { DataNotice } from "@/components/shell/data-notice";
import { modelOptions, ROLES, type Role } from "@/components/screens/new-run";
import { ConnectionsBody } from "@/components/screens/connections";

type KeyProvider = "anthropic" | "google" | "openai" | "xai";
type RunDefaults = Settings["runDefaults"];

// Listed in the order Tripwire picks a provider when a role is left on Automatic.
const KEY_PROVIDERS: { id: KeyProvider; name: string; what: string; env: string }[] = [
  { id: "anthropic", name: "Anthropic", what: "Claude models. First pick for the Lead.", env: "ANTHROPIC_API_KEY" },
  { id: "google", name: "Google", what: "Gemini models.", env: "GOOGLE_API_KEY" },
  { id: "openai", name: "OpenAI", what: "GPT models.", env: "OPENAI_API_KEY" },
  { id: "xai", name: "xAI", what: "Grok models. Grok has no account sign-in for apps, so it needs a key.", env: "XAI_API_KEY" },
];
const AUTO: Record<Role, string> = {
  lead: "same as the strong tier.",
  strong: "the strong model of your first provider with a key (Anthropic, then Google, OpenAI, xAI).",
  cheap: "that same provider's cheap model.",
  reviewer: "a second provider's strong model when you have one, so findings get a fresh pair of eyes.",
  fallback: "a second provider's cheap model, when you have one.",
};
type NumKey = "budgetUsd" | "concurrency" | "maxAgents" | "rateLimitPerSecond";
const BROWSER_CHOICES = [["chromium", "Chromium", "Chrome and Edge"], ["firefox", "Firefox", "Gecko"], ["webkit", "WebKit", "Safari"]] as const;
const RD: { key: NumKey; label: string; hint: string; min: number; max: number; step: number; int?: boolean }[] = [
  { key: "budgetUsd", label: "Budget cap per run (USD)", hint: "$0.05 to $100. A run wraps up before it goes over.", min: 0.05, max: 100, step: 0.05 },
  { key: "concurrency", label: "Agents at once", hint: "1 to 8. More is faster and pokes your site harder.", min: 1, max: 8, step: 1, int: true },
  { key: "maxAgents", label: "Team size cap", hint: "1 to 40 agents over the whole run.", min: 1, max: 40, step: 1, int: true },
  { key: "rateLimitPerSecond", label: "Requests per second", hint: "1 to 50. The ceiling for the whole team against your site.", min: 1, max: 50, step: 1, int: true },
];
const NAV = [
  { id: "keys", label: "API keys" }, { id: "ollama", label: "Local models" }, { id: "models", label: "Default models" },
  { id: "defaults", label: "Run defaults" }, { id: "connections", label: "Connections" }, { id: "data", label: "Your data" },
];
const OTHER = "__other__";

function Section({ id, icon, title, intro, right, children }: { id: string; icon: React.ReactNode; title: string; intro?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-6 p-5" aria-labelledby={`${id}-title`} role="region">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-[10px] border border-border bg-secondary text-primary [&_svg]:size-4">{icon}</span>
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="font-display text-[16px] font-semibold leading-tight">{title}</h2>
            {intro ? <p className="mt-1 max-w-2xl text-[13px] text-muted-foreground">{intro}</p> : null}
          </div>
        </div>
        {right ? <div className="shrink-0">{right}</div> : null}
      </div>
      {children}
    </Card>
  );
}

function SaveBar({ busy, disabled, onSave, onDiscard }: { busy: boolean; disabled?: boolean; onSave: () => void; onDiscard: () => void }) {
  return (
    <div className="flex gap-2">
      <Button variant="ghost" size="sm" disabled={busy} onClick={onDiscard}>Discard</Button>
      <SpringButton size="sm" disabled={busy || disabled} onClick={onSave}><Save /> {busy ? "Saving" : "Save"}</SpringButton>
    </div>
  );
}

function KeyRow({ p, status, onChange }: { p: (typeof KEY_PROVIDERS)[number]; status: Settings["keys"][string] | undefined; onChange: (s: Settings) => void }) {
  const toast = useToast();
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api<Settings>(`/api/settings/keys/${p.id}`, { method: "PUT", json: { value: value.trim() } });
      setValue("");
      onChange(res);
      toast({ title: `${p.name} key saved`, body: "Encrypted on this computer. It will not be shown again.", tone: "success" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api<Settings>(`/api/settings/keys/${p.id}`, { method: "DELETE" });
      onChange(res);
      toast({ title: `${p.name} key removed`, body: res.keys[p.id]?.set ? "Falling back to the one in .env." : "Agents on this provider sit out until you add one.", tone: "info" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const badge = !status?.set
    ? <Badge tone="notrun">Not set</Badge>
    : <Badge tone="pass"><Check className="size-3" strokeWidth={3} /> {status.source === "settings" ? "Saved here" : "From .env"}</Badge>;
  return (
    <form onSubmit={save} className="grid items-start gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[220px_minmax(0,1fr)]">
      <div>
        <div className="flex items-center gap-2"><span className="text-[13.5px] font-medium">{p.name}</span>{badge}</div>
        <p className="mt-0.5 text-[12px] text-muted-foreground">{p.what}</p>
      </div>
      <div>
        <div className="flex gap-2">
          <Input type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" value={value} onChange={(e) => setValue(e.target.value)}
            aria-label={`${p.name} API key`} placeholder={status?.set ? "Paste a new key to replace it" : `Paste your ${p.name} key`} className="font-mono text-[12.5px]" />
          <Button type="submit" variant="secondary" disabled={busy || !value.trim()}><Save /> Save</Button>
          {status?.source === "settings" ? (
            <Tip content="Remove the saved key">
              <Button type="button" variant="ghost" size="icon" disabled={busy} onClick={() => void remove()} aria-label={`Remove the ${p.name} key`}><Trash2 /></Button>
            </Tip>
          ) : null}
        </div>
        {err ? <p className="mt-1.5 text-[12px] text-fail" role="alert">{err}</p> : (
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            {status?.source === "env" ? <>Read from <span className="font-mono">{p.env}</span> in .env. A key saved here takes over.</>
              : status?.source === "settings" ? "Encrypted on this computer. Remove it to fall back to .env."
              : <>Or put it in .env as <span className="font-mono">{p.env}</span>.</>}
          </p>
        )}
      </div>
    </form>
  );
}

function OllamaSection({ s, onChange, reload }: { s: Settings; onChange: (v: Settings) => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const [url, setUrl] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const value = url ?? s.ollamaUrl;
  const o = s.ollama;
  const save = async (u: string | null) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api<Settings>("/api/settings/ollama", { method: "PUT", json: { url: u } });
      onChange(res);
      setUrl(null);
      toast({ title: u ? "Ollama URL saved" : "Back to the default URL", body: res.ollama?.reachable ? "Ollama answered. Free mode is ready." : "Saved, but nothing is answering there yet.", tone: res.ollama?.reachable ? "success" : "info" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const check = async () => { setChecking(true); await reload(); setChecking(false); };
  return (
    <Section id="ollama" icon={<Cpu />} title="Local models (Ollama)"
      intro="Free mode runs every agent on Ollama on this computer: no keys, no bill, nothing leaves the machine. Slower and less sharp than the big models, and just right for sensitive sites."
      right={<Button variant="ghost" size="sm" disabled={checking} onClick={() => void check()}><RefreshCw className={cn(checking && "animate-spin")} /> Check again</Button>}>
      {o ? (o.reachable ? (
        <Callout tone="success" icon={<Check />} title={`Ollama is up at ${o.url}`}>
          {o.models.length ? <>{o.models.length} model{o.models.length === 1 ? "" : "s"} pulled: <span className="font-mono text-[12.5px]">{o.models.join(", ")}</span></> : <>No models yet. Pull one with <Kbd>ollama pull qwen3:4b</Kbd></>}
        </Callout>
      ) : <Callout tone="warn" title="Ollama is not answering">{o.error}</Callout>) : <Skeleton className="h-14" />}
      <form className="mt-4 flex flex-wrap items-start gap-2" onSubmit={(e) => { e.preventDefault(); void save(value.trim()); }}>
        <Field label="Ollama URL" className="w-[340px]" error={err ?? undefined}
          hint={s.ollamaUrlSource === "settings" ? "Saved here." : s.ollamaUrlSource === "env" ? "From OLLAMA_URL in .env." : "The default address."}>
          <Input value={value} onChange={(e) => setUrl(e.target.value)} spellCheck={false} className="font-mono text-[12.5px]" aria-label="Ollama URL" />
        </Field>
        <div className="flex gap-2 pt-[26px]">
          <Button type="submit" variant="secondary" disabled={busy || url === null || !value.trim()}><Save /> Save</Button>
          {s.ollamaUrlSource === "settings" ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}><Undo2 /> Use the default</Button> : null}
        </div>
      </form>
    </Section>
  );
}

function ModelsSection({ s, onChange }: { s: Settings; onChange: (v: Settings) => void }) {
  const toast = useToast();
  const [draft, setDraft] = React.useState<Partial<Record<Role, string>> | null>(null);
  const [typing, setTyping] = React.useState<Role[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const saved = s.models ?? {};
  const cur = draft ?? saved;
  const groups = React.useMemo(() => modelOptions(s).filter(([g]) => g !== "Your defaults"), [s]);
  const known = React.useMemo(() => new Set(groups.flatMap(([, list]) => list.map((o) => o.value))), [groups]);
  const dirty = draft !== null && ROLES.some((r) => (draft[r.id] ?? "").trim() !== (saved[r.id] ?? ""));
  const set = (r: Role, v: string) => setDraft({ ...cur, [r]: v });
  const reset = () => { setDraft(null); setTyping([]); setErr(null); };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = Object.fromEntries(ROLES.map((r) => [r.id, (cur[r.id] ?? "").trim()]).filter(([, v]) => v));
      const res = await api<Settings>("/api/settings/models", { method: "PUT", json: body });
      onChange(res);
      setDraft(null);
      setTyping([]);
      toast({ title: "Default models saved", body: "New runs start with these. A run can still pick its own.", tone: "success" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Section id="models" icon={<Bot />} title="Default models"
      intro="Which brain each role gets when a run does not pick one. Leave a role on Automatic and Tripwire picks from the keys you have."
      right={dirty ? <SaveBar busy={busy} onSave={() => void save()} onDiscard={reset} /> : null}>
      <div className="divide-y divide-border">
        {ROLES.map((r) => {
          const v = cur[r.id] ?? "";
          const isTyping = typing.includes(r.id);
          return (
            <div key={r.id} className="grid items-start gap-3 py-3 first:pt-0 last:pb-0 md:grid-cols-[220px_minmax(0,1fr)]">
              <div>
                <div className="text-[13.5px] font-medium">{r.label}</div>
                <p className="mt-0.5 text-[12px] text-muted-foreground">{r.hint}</p>
              </div>
              <div>
                {isTyping ? (
                  <div className="flex gap-2">
                    <Input autoFocus value={v} onChange={(e) => set(r.id, e.target.value)} placeholder="provider:model, for example anthropic:claude-sonnet-5-5"
                      spellCheck={false} className="font-mono text-[12.5px]" aria-label={`${r.label} model`} />
                    <Button type="button" variant="ghost" onClick={() => { setTyping(typing.filter((x) => x !== r.id)); if (v && !known.has(v) && v !== saved[r.id]) set(r.id, saved[r.id] ?? ""); }}>Back to the list</Button>
                  </div>
                ) : (
                  <Select value={v} aria-label={`${r.label} model`} className="font-mono text-[12.5px]"
                    onChange={(e) => (e.target.value === OTHER ? setTyping([...typing, r.id]) : set(r.id, e.target.value))}>
                    <option value="">Automatic</option>
                    {v && !known.has(v) ? <optgroup label="Saved"><option value={v}>{v}</option></optgroup> : null}
                    {groups.map(([g, list]) => (
                      <optgroup key={g} label={g}>{list.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}</optgroup>
                    ))}
                    <option value={OTHER}>Something else (type it)</option>
                  </Select>
                )}
                <p className="mt-1.5 text-[12px] text-muted-foreground">{v ? "Runs use this unless they pick another." : `Automatic: ${AUTO[r.id]}`}</p>
              </div>
            </div>
          );
        })}
      </div>
      {err ? <p className="mt-3 text-[12.5px] text-fail" role="alert">{err}</p> : null}
      <p className="mt-4 text-[12px] text-muted-foreground">A <span className="font-mono">models</span> block in tripwire.config.ts fills any role left on Automatic. The New run screen can still swap any of these for one run.</p>
    </Section>
  );
}

function RunDefaultsSection({ s, onChange }: { s: Settings; onChange: (v: Settings) => void }) {
  const toast = useToast();
  const [draft, setDraft] = React.useState<Partial<Record<NumKey, string>>>({});
  const [browsers, setBrowsers] = React.useState<RunDefaults["browsers"] | null>(null);
  const [challenge, setChallenge] = React.useState<RunDefaults["challenge"] | null>(null);
  const curBrowsers = browsers ?? s.runDefaults.browsers;
  const curChallenge = challenge ?? s.runDefaults.challenge;
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const val = (k: NumKey) => draft[k] ?? String(s.runDefaults[k]);
  const bad = RD.filter((f) => {
    const raw = val(f.key).trim();
    const n = Number(raw);
    return raw === "" || !Number.isFinite(n) || n < f.min || n > f.max || (f.int && !Number.isInteger(n));
  }).map((f) => f.key);
  const dirty = RD.some((f) => draft[f.key] !== undefined && Number(draft[f.key]) !== s.runDefaults[f.key])
    || curChallenge !== s.runDefaults.challenge || [...curBrowsers].sort().join() !== [...s.runDefaults.browsers].sort().join();
  const noBrowser = curBrowsers.length === 0;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api<Settings>("/api/settings/run-defaults", { method: "PUT", json: { ...Object.fromEntries(RD.map((f) => [f.key, Number(val(f.key))])), browsers: curBrowsers, challenge: curChallenge } });
      onChange(res);
      setDraft({}); setBrowsers(null); setChallenge(null);
      toast({ title: "Run defaults saved", body: "New runs start from these.", tone: "success" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Section id="defaults" icon={<Gauge />} title="Run defaults"
      intro="Where every new run starts. A project can set its own budget and rate limit, and the New run screen can change them for one run."
      right={dirty || bad.length ? <SaveBar busy={busy} disabled={bad.length > 0 || noBrowser} onSave={() => void save()} onDiscard={() => { setDraft({}); setBrowsers(null); setChallenge(null); setErr(null); }} /> : null}>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {RD.map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint} error={bad.includes(f.key) ? `Pick ${f.int ? "a whole number" : "a number"} from ${f.min} to ${f.max}.` : undefined}>
            <Input type="number" inputMode={f.int ? "numeric" : "decimal"} min={f.min} max={f.max} step={f.step} aria-label={f.label}
              value={val(f.key)} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
          </Field>
        ))}
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Field label="Browsers" hint="What a new run tests in." error={noBrowser ? "Pick at least one browser." : undefined}>
          <div className="flex flex-wrap gap-2">
            {BROWSER_CHOICES.map(([id, label, hint]) => {
              const on = curBrowsers.includes(id);
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => setBrowsers(on ? curBrowsers.filter((b) => b !== id) : [...curBrowsers, id])}
                  className={cn("inline-flex h-11 items-center gap-2.5 rounded-[14px] border px-3.5 text-left transition-colors", on ? "border-primary/60 bg-primary/10" : "border-border hover:border-input hover:bg-accent/40")}>
                  <span className={cn("grid size-4 place-items-center rounded-[5px] border transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>{on ? <Check className="size-3" strokeWidth={3} /> : null}</span>
                  <span className="leading-tight"><span className="block text-[13px] font-medium">{label}</span><span className="block text-[11.5px] text-muted-foreground">{hint}</span></span>
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Challenge round" hint="Which bugs must survive a Skeptic before they count.">
          <Select aria-label="Default challenge round" value={curChallenge} onChange={(e) => setChallenge(e.target.value as RunDefaults["challenge"])}>
            <option value="project">Each project's own setting (Critical and High unless it says otherwise)</option>
            <option value="serious">Critical and High bugs</option>
            <option value="all">Every bug</option>
            <option value="off">Off: single review</option>
          </Select>
        </Field>
      </div>
      {err ? <p className="mt-3 text-[12.5px] text-fail" role="alert">{err}</p> : null}
    </Section>
  );
}

function ConnectionsSection() {
  return (
    <Section id="connections" icon={<Plug />} title="Connections" intro="Send bugs where your team already works. Values saved here are encrypted on this computer and win over .env and tripwire.config.ts.">
      <ConnectionsBody />
    </Section>
  );
}

function DataSection() {
  const { data } = useApi<{ root: string }>("/api/health");
  const root = data?.root;
  const sep = root?.includes("\\") ? "\\" : "/";
  const at = (p: string) => (root ? `${root}${sep}${p}` : p);
  const rows: [string, string][] = [
    ["Runs, evidence and reports", at("tripwire-runs")],
    ["Projects, settings and keys", at(".tripwire")],
    ["Playbooks", at("playbooks")],
  ];
  return (
    <Section id="data" icon={<Database />} title="Your data" intro="Everything Tripwire keeps lives on this computer. Delete a folder and it is gone; there is no cloud copy.">
      <dl className="grid gap-x-6 gap-y-2 text-[13px] md:grid-cols-[220px_minmax(0,1fr)]">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="break-all font-mono text-[12.5px]">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      <DataNotice compact className="mt-4" />
    </Section>
  );
}

function SectionNav({ ready }: { ready: boolean }) {
  const reduce = useReducedMotion();
  const [active, setActive] = React.useState(NAV[0].id);
  React.useEffect(() => {
    if (!ready) return;
    const els = NAV.map((n) => document.getElementById(n.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver((entries) => {
      const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (hit) setActive(hit.target.id);
    }, { rootMargin: "0px 0px -65% 0px" });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [ready]);
  return (
    <nav aria-label="Settings sections" className="sticky top-6 hidden w-[180px] shrink-0 self-start lg:block">
      <ul className="space-y-0.5">
        {NAV.map((n) => {
          const on = active === n.id;
          return (
            <li key={n.id} className="relative">
              {on ? (
                <motion.span layoutId="settings-nav" aria-hidden className="absolute inset-0 rounded-[8px] bg-accent"
                  transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 34 }}>
                  <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-primary" />
                </motion.span>
              ) : null}
              <a href={`#${n.id}`} aria-current={on ? "true" : undefined} onClick={() => setActive(n.id)}
                className={cn("relative block rounded-[8px] px-3 py-1.5 text-[13px] transition-colors", on ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>{n.label}</a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function SettingsScreen() {
  const { data, error, loading, reload, setData } = useApi<Settings>("/api/providers");
  const apply = React.useCallback((v: Settings) => setData((d) => ({ ...(d ?? {}), ...v, ollama: v.ollama ?? d?.ollama }) as Settings), [setData]);
  return (
    <Page>
      <PageHeader title="Settings" description="Keys, models and limits for App mode. Claude Code mode runs on your own Claude plan and needs none of this." />
      {error && !data ? <Callout tone="error" title="Could not load settings" className="mb-4">{error}</Callout> : null}
      <div className="flex items-start gap-8">
        <SectionNav ready={!!data} />
        <div className="min-w-0 flex-1 space-y-4">
          {loading || !data ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-[200px] rounded-[22px]" />) : (
            <>
              <Section id="keys" icon={<KeyRound />} title="API keys"
                intro={<>App mode calls these providers with your own keys. Keys saved here are encrypted on this computer and never shown again, not even to you. A key here takes over from <span className="font-mono text-[12.5px]">.env</span>.</>}>
                <div className="divide-y divide-border">
                  {KEY_PROVIDERS.map((p) => <KeyRow key={p.id} p={p} status={data.keys[p.id]} onChange={apply} />)}
                </div>
              </Section>
              <OllamaSection s={data} onChange={apply} reload={reload} />
              <ModelsSection s={data} onChange={apply} />
              <RunDefaultsSection s={data} onChange={apply} />
              <ConnectionsSection />
              <DataSection />
            </>
          )}
        </div>
      </div>
    </Page>
  );
}
