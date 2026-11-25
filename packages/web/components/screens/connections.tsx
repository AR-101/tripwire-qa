"use client";
// Settings → Connections: Jira, MCP servers (tickets and run summaries only, never testing
// tools) and GitHub. Saved values are encrypted on this computer; tokens and secret header or
// env values are write-only and never come back to the browser.
import * as React from "react";
import Link from "next/link";
import { Check, ClipboardCopy, GitPullRequest, Loader2, Pencil, Plug, PlugZap, Plus, Save, Server, Ticket, Trash2, TriangleAlert, Wrench } from "lucide-react";
import type { JiraCheck, JiraView, McpServerSpec, McpServerView, McpToolsView } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Checkbox, Field, Input, Select, Skeleton, Textarea } from "@/components/ui/primitives";
import { Dialog, DialogContent, Tip } from "@/components/ui/overlay";
import { SpringButton } from "@/components/motion/spring-button";
import { Segmented } from "@/components/motion/segmented";
import { useToast } from "@/components/motion/toast";

const KEEP = "••••••••";
const SEVS = ["Critical", "High", "Medium", "Low"] as const;
const from = (src?: string) => (src === "settings" ? "Saved here" : src === ".env" ? "From .env" : src === "tripwire.config.ts" ? "From tripwire.config.ts" : src === "default" ? "Default" : undefined);

function Block({ icon, title, badge, intro, right, children }: { icon: React.ReactNode; title: string; badge?: React.ReactNode; intro: React.ReactNode; right?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="py-5 first:pt-0 last:pb-0">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[14px] font-medium"><span className="text-muted-foreground [&_svg]:size-4">{icon}</span>{title}{badge}</div>
          <p className="mt-1 max-w-2xl text-[12.5px] text-muted-foreground">{intro}</p>
        </div>
        {right ? <div className="flex shrink-0 gap-2">{right}</div> : null}
      </div>
      {children}
    </div>
  );
}

// ---------- Jira ----------

type JiraDraft = { site: string; email: string; token: string; project: string; issueType: string; labels: string; priorities: Record<string, string> };
const toDraft = (v: JiraView): JiraDraft => ({ site: v.site, email: v.email, token: "", project: v.project, issueType: v.issueType, labels: v.labels.join(", "), priorities: { ...v.priorities } });
const toBody = (d: JiraDraft) => ({
  site: d.site.trim(), email: d.email.trim(), token: d.token.trim() || undefined, project: d.project.trim().toUpperCase(),
  issueType: d.issueType.trim(), labels: d.labels.split(",").map((x) => x.trim()).filter(Boolean),
  priorities: Object.fromEntries(SEVS.map((s) => [s, (d.priorities[s] ?? "").trim()]).filter(([, v]) => v)),
});

function JiraBlock() {
  const toast = useToast();
  const { data: v, setData } = useApi<JiraView>("/api/integrations/jira");
  const [d, setD] = React.useState<JiraDraft | null>(null);
  const [busy, setBusy] = React.useState<"save" | "test" | "remove" | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [check, setCheck] = React.useState<JiraCheck | null>(null);
  if (!v) return <Skeleton className="h-40" />;
  const cur = d ?? toDraft(v);
  const set = (patch: Partial<JiraDraft>) => { setD({ ...cur, ...patch }); setCheck(null); };
  const dirty = d !== null && JSON.stringify(toBody(d)) !== JSON.stringify(toBody(toDraft(v)));
  const run = async (what: "save" | "test" | "remove") => {
    setBusy(what);
    setErr(null);
    try {
      if (what === "test") {
        const c = await api<JiraCheck>("/api/integrations/jira/check", { method: "POST", json: { draft: toBody(cur) } });
        setCheck(c);
      } else if (what === "save") {
        const res = await api<JiraView>("/api/integrations/jira", { method: "PUT", json: toBody(cur) });
        setData(res);
        setD(null);
        toast({ title: "Jira settings saved", body: res.ready ? "Encrypted on this computer. Reports can file tickets now." : "Saved. A few fields still to go before tickets can flow.", tone: res.ready ? "success" : "info" });
      } else {
        const res = await api<JiraView>("/api/integrations/jira", { method: "DELETE" });
        setData(res);
        setD(null);
        setCheck(null);
        toast({ title: "Saved Jira settings removed", body: res.ready ? "Falling back to .env and tripwire.config.ts." : "Jira is disconnected.", tone: "info" });
      }
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  };
  const hint = (k: string) => from(v.sources[k]);
  return (
    <Block icon={<Ticket />} title="Jira" badge={v.ready ? <Badge tone="pass"><Check className="size-3" strokeWidth={3} /> Connected</Badge> : <Badge tone="notrun">Not connected</Badge>}
      intro={<>One issue per confirmed bug, with the steps, screenshots, clip and fix guide, and the priority set from severity. Push again and nothing is filed twice: each issue carries a <span className="font-mono">tripwire-</span> label Tripwire looks for.</>}
      right={<>
        {v.saved.length ? <Tip content="Forget what is saved here"><Button variant="ghost" size="icon" disabled={!!busy} onClick={() => void run("remove")} aria-label="Remove saved Jira settings"><Trash2 /></Button></Tip> : null}
        <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => void run("test")}>{busy === "test" ? <Loader2 className="animate-spin" /> : <Plug />} Test connection</Button>
        <SpringButton size="sm" disabled={!!busy || !dirty} onClick={() => void run("save")}><Save /> {busy === "save" ? "Saving" : "Save"}</SpringButton>
      </>}>
      <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (dirty) void run("save"); }} autoComplete="off">
        <Field label="Site" hint={hint("site") ?? "Like https://your-team.atlassian.net. Or JIRA_SITE in .env."}>
          <Input value={cur.site} onChange={(e) => set({ site: e.target.value })} placeholder="https://your-team.atlassian.net" spellCheck={false} className="font-mono text-[12.5px]" aria-label="Jira site" />
        </Field>
        <Field label="Email" hint={hint("email") ?? "The account the token belongs to. Or JIRA_EMAIL."}>
          <Input value={cur.email} onChange={(e) => set({ email: e.target.value })} placeholder="you@company.com" spellCheck={false} aria-label="Jira email" />
        </Field>
        <Field label="API token" hint={v.tokenSet ? `${hint("token") ?? "Set"}. It is never shown again; paste a new one to replace it.` : <>From id.atlassian.com, Security, API tokens. Or JIRA_API_TOKEN.</>}>
          <Input type="password" value={cur.token} onChange={(e) => set({ token: e.target.value })} placeholder={v.tokenSet ? "Saved. Paste a new one to replace it" : "Paste your API token"}
            autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" className="font-mono text-[12.5px]" aria-label="Jira API token" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Project key" hint={hint("project") ?? "Like QA"}>
            <Input value={cur.project} onChange={(e) => set({ project: e.target.value.toUpperCase() })} placeholder="QA" spellCheck={false} className="font-mono text-[12.5px] uppercase" aria-label="Jira project key" />
          </Field>
          <Field label="Issue type" hint={hint("issueType")}>
            <Input value={cur.issueType} onChange={(e) => set({ issueType: e.target.value })} placeholder="Bug" aria-label="Jira issue type" />
          </Field>
        </div>
        <Field label="Priority for each severity" hint="Jira's priority names. Test connection checks they exist." className="md:col-span-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {SEVS.map((s) => (
              <label key={s} className="flex items-center gap-2 rounded-[10px] border border-border px-2.5 py-1.5">
                <span className="size-2 shrink-0 rounded-full" style={{ background: `var(--sev-${s.toLowerCase()})` }} aria-hidden />
                <span className="w-[58px] shrink-0 text-[12.5px] text-muted-foreground">{s}</span>
                <input value={cur.priorities[s] ?? ""} onChange={(e) => set({ priorities: { ...cur.priorities, [s]: e.target.value } })} aria-label={`Jira priority for ${s}`}
                  className="min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
              </label>
            ))}
          </div>
        </Field>
        <Field label="Labels" hint="Comma separated, added to every issue." className="md:col-span-2">
          <Input value={cur.labels} onChange={(e) => set({ labels: e.target.value })} placeholder="tripwire" aria-label="Jira labels" />
        </Field>
      </form>
      {err ? <p className="mt-2 text-[12.5px] text-fail" role="alert">{err}</p> : null}
      {check ? (
        <Callout className="mt-3" tone={check.ok ? "success" : "warn"} icon={check.ok ? <Check /> : <TriangleAlert />}
          title={check.ok ? `Connected as ${check.account}` : check.account ? `Signed in as ${check.account}, with a few things to fix` : "Not connected yet"}>
          <ul className="space-y-0.5 text-[12.5px]">
            {check.project ? <li>Project {check.project.key}: {check.project.name}. Issue types: {check.project.issueTypes.join(", ")}.</li> : null}
            {check.priorities.length ? <li>Priorities: {check.priorities.map((p) => `${p.severity} → ${p.priority}${p.exists ? "" : " (missing)"}`).join(", ")}.</li> : null}
            {check.problems.map((p) => <li key={p} className="text-foreground">{p}</li>)}
            {check.ok ? <li>Nothing was written. {d ? "Save to keep these settings." : "Reports can file tickets now."}</li> : null}
          </ul>
        </Callout>
      ) : null}
    </Block>
  );
}

// ---------- MCP servers ----------

type Purpose = "create" | "search" | "notify";
interface ServerDraft {
  name: string; transport: "stdio" | "http"; command: string; args: string; env: string; cwd: string; url: string; headers: string;
  create: string; createArgs: string; search: string; searchArgs: string; notify: string; notifyArgs: string; onFinish: boolean;
}
const json = (v: unknown) => JSON.stringify(v ?? {}, null, 2);
const kv = (m: Record<string, string> | undefined, sep: string) => Object.entries(m ?? {}).map(([k, v]) => `${k}${sep}${v}`).join("\n");
function parseKv(text: string, sep: "=" | ":", what: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(sep);
    if (at < 1) throw new Error(`${what}: "${line}" needs ${sep === "=" ? "NAME=value" : "Name: value"}`);
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}
const fromServer = (name: string, s?: McpServerSpec): ServerDraft => ({
  name, transport: s?.url ? "http" : "stdio", command: s?.command ?? "", args: (s?.args ?? []).join("\n"), env: kv(s?.env, "="), cwd: s?.cwd ?? "",
  url: s?.url ?? "", headers: kv(s?.headers, ": "),
  create: s?.tickets?.create?.tool ?? "", createArgs: s?.tickets?.create ? json(s.tickets.create.args) : "",
  search: s?.tickets?.search?.tool ?? "", searchArgs: s?.tickets?.search ? json(s.tickets.search.args) : "",
  notify: s?.notify?.tool ?? "", notifyArgs: s?.notify ? json(s.notify.args) : "", onFinish: !!s?.notify?.onFinish,
});
function toSpec(d: ServerDraft): McpServerSpec {
  const args = (label: string, text: string) => {
    try { const v = JSON.parse(text || "{}"); if (!v || typeof v !== "object" || Array.isArray(v)) throw 0; return v as Record<string, unknown>; }
    catch { throw new Error(`${label} arguments must be a JSON object, like {"title": "{{title}}"}`); }
  };
  const base: McpServerSpec = d.transport === "http"
    ? { url: d.url.trim(), headers: parseKv(d.headers, ":", "Headers") }
    : { command: d.command.trim(), args: d.args.split("\n").map((a) => a.trim()).filter(Boolean), env: parseKv(d.env, "=", "Environment"), cwd: d.cwd.trim() || undefined };
  if (d.create) base.tickets = { create: { tool: d.create, args: args("Ticket", d.createArgs) }, ...(d.search ? { search: { tool: d.search, args: args("Search", d.searchArgs) } } : {}) };
  if (d.notify) base.notify = { tool: d.notify, args: args("Notify", d.notifyArgs), onFinish: d.onFinish || undefined };
  return base;
}
const describe = (d: ServerDraft) => (d.transport === "http" ? `HTTP ${d.url || "(no URL yet)"}` : [d.command || "(no command yet)", ...d.args.split("\n").map((a) => a.trim()).filter(Boolean).map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a))].join(" "));

function ServerEditor({ initial, existing, onSaved, onClose }: { initial: ServerDraft; existing: boolean; onSaved: (s: McpServerView) => void; onClose: () => void }) {
  const toast = useToast();
  const [d, setD] = React.useState(initial);
  const [tools, setTools] = React.useState<McpToolsView | null>(null);
  const [busy, setBusy] = React.useState<"tools" | "save" | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const set = (p: Partial<ServerDraft>) => setD((x) => ({ ...x, ...p }));
  const findTools = async () => {
    setBusy("tools");
    setErr(null);
    try {
      const t = await api<McpToolsView>(`/api/integrations/mcp/${encodeURIComponent(d.name)}/tools`, { method: "POST", json: { draft: toSpec(d) } });
      setTools(t);
      // Prefill any purpose not picked yet from the server's own input schemas.
      setD((x) => {
        const n = { ...x };
        for (const p of ["create", "search", "notify"] as Purpose[]) {
          const s = t.suggest[p];
          if (s && !n[p]) { n[p] = s.tool; n[`${p}Args` as const] = json(s.args); }
        }
        return n;
      });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  };
  const pickTool = (p: Purpose, name: string) => {
    const tool = tools?.tools.find((t) => t.name === name);
    const s = tools?.suggest[p]?.tool === name ? tools.suggest[p] : undefined;
    set({ [p]: name, [`${p}Args`]: name ? json(s?.args ?? Object.fromEntries(Object.keys((tool?.inputSchema as { properties?: object })?.properties ?? {}).map((k) => [k, ""]))) : "" } as Partial<ServerDraft>);
  };
  const save = async () => {
    setBusy("save");
    setErr(null);
    try {
      const s = await api<McpServerView>(`/api/integrations/mcp/${encodeURIComponent(d.name)}`, { method: "PUT", json: toSpec(d) });
      onSaved(s);
      toast({ title: `${d.name} saved`, body: s.tickets ? "Reports can send tickets through it now." : "Saved. Pick a ticket tool to file tickets with it.", tone: "success" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  };
  const toolSelect = (p: Purpose, label: string, hint: string) => (
    <div className="grid gap-2 md:grid-cols-[200px_minmax(0,1fr)]">
      <Field label={label} hint={hint}>
        {tools ? (
          <Select value={d[p]} onChange={(e) => pickTool(p, e.target.value)} aria-label={label}>
            <option value="">None</option>
            {tools.tools.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
          </Select>
        ) : <Input value={d[p]} onChange={(e) => set({ [p]: e.target.value } as Partial<ServerDraft>)} placeholder="tool name" className="font-mono text-[12.5px]" aria-label={label} />}
      </Field>
      {d[p] ? (
        <Field label="Arguments" hint={tools?.suggest[p]?.tool === d[p] && tools.suggest[p]!.needs.length ? `Fill in: ${tools.suggest[p]!.needs.join(", ")}` : "JSON. {{fields}} are filled in per bug."}>
          <Textarea value={d[`${p}Args` as const]} onChange={(e) => set({ [`${p}Args`]: e.target.value } as Partial<ServerDraft>)} rows={4} spellCheck={false} className="font-mono text-[12px]" aria-label={`${label} arguments`} />
        </Field>
      ) : null}
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <Field label="Name" hint="Letters, digits, - and _. Tickets use it: --to mcp:NAME.">
          <Input value={d.name} disabled={existing} onChange={(e) => set({ name: e.target.value.trim() })} placeholder="linear" spellCheck={false} className="font-mono text-[12.5px]" aria-label="Server name" />
        </Field>
        <Segmented ariaLabel="Transport" size="sm" value={d.transport} onChange={(t) => set({ transport: t })}
          options={[{ id: "stdio", label: "Command on this computer" }, { id: "http", label: "HTTP server" }]} />
      </div>
      {d.transport === "stdio" ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Command" hint="Like npx or node."><Input value={d.command} onChange={(e) => set({ command: e.target.value })} placeholder="npx" spellCheck={false} className="font-mono text-[12.5px]" aria-label="Command" /></Field>
          <Field label="Working folder" hint="Optional. Default: the project folder."><Input value={d.cwd} onChange={(e) => set({ cwd: e.target.value })} spellCheck={false} className="font-mono text-[12.5px]" aria-label="Working folder" /></Field>
          <Field label="Arguments" hint="One per line."><Textarea value={d.args} onChange={(e) => set({ args: e.target.value })} rows={3} spellCheck={false} className="font-mono text-[12px]" aria-label="Arguments" /></Field>
          <Field label="Environment" hint={<>NAME=value, one per line. Write <span className="font-mono">env:NAME</span> to read it from .env.</>}><Textarea value={d.env} onChange={(e) => set({ env: e.target.value })} rows={3} spellCheck={false} className="font-mono text-[12px]" aria-label="Environment" placeholder="LINEAR_API_KEY=env:LINEAR_API_KEY" /></Field>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="URL" hint="https, or http on this computer."><Input value={d.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://mcp.example.com/mcp" spellCheck={false} className="font-mono text-[12.5px]" aria-label="Server URL" /></Field>
          <Field label="Headers" hint={<>Name: value, one per line. <span className="font-mono">env:NAME</span> reads .env.</>}><Textarea value={d.headers} onChange={(e) => set({ headers: e.target.value })} rows={3} spellCheck={false} className="font-mono text-[12px]" aria-label="Headers" placeholder="Authorization: env:TRACKER_TOKEN" /></Field>
        </div>
      )}
      <div className="rounded-[10px] border border-border bg-secondary/50 px-3 py-2 text-[12px]">
        <span className="text-muted-foreground">Tripwire will run </span><span className="break-all font-mono">{describe(d)}</span>
        {(d.transport === "stdio" ? d.env : d.headers).includes(KEEP) ? <span className="text-muted-foreground"> (saved secret values stay as they are)</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" disabled={!!busy || !d.name || (d.transport === "stdio" ? !d.command : !d.url)} onClick={() => void findTools()}>
          {busy === "tools" ? <Loader2 className="animate-spin" /> : <Wrench />} {tools ? "Ask again" : "Start it and list its tools"}
        </Button>
        {tools ? <span className="text-[12.5px] text-muted-foreground">{tools.tools.length} tool{tools.tools.length === 1 ? "" : "s"}. Picked the likely ones for you.</span> : <span className="text-[12.5px] text-muted-foreground">Starts the server once, reads its tool list, then stops it.</span>}
      </div>
      {toolSelect("create", "Ticket tool", "Files one ticket.")}
      {toolSelect("search", "Search tool", "Optional. Finds a ticket by its Tripwire ID.")}
      {toolSelect("notify", "Message tool", "Optional. Posts a run summary.")}
      {d.notify ? <Checkbox checked={d.onFinish} onChange={(v) => set({ onFinish: v })} label="Post the summary after every App mode run" /> : null}
      {err ? <p className="text-[12.5px] text-fail" role="alert">{err}</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={!!busy} onClick={onClose}>Cancel</Button>
        <SpringButton disabled={!!busy || !d.name} onClick={() => void save()}><Save /> {busy === "save" ? "Saving" : "Save server"}</SpringButton>
      </div>
    </div>
  );
}

function McpBlock() {
  const toast = useToast();
  const { data, setData, reload } = useApi<McpServerView[]>("/api/integrations/mcp");
  const [editing, setEditing] = React.useState<{ draft: ServerDraft; existing: boolean } | null>(null);
  const [toolsOf, setToolsOf] = React.useState<{ name: string; data?: McpToolsView; err?: string } | null>(null);
  const remove = async (name: string) => {
    try {
      await api(`/api/integrations/mcp/${encodeURIComponent(name)}`, { method: "DELETE" });
      await reload();
      toast({ title: `${name} removed`, tone: "info" });
    } catch (x) { toast({ title: "Could not remove it", body: (x as Error).message, tone: "error" }); }
  };
  const showTools = async (name: string) => {
    setToolsOf({ name });
    try { setToolsOf({ name, data: await api<McpToolsView>(`/api/integrations/mcp/${encodeURIComponent(name)}/tools`) }); }
    catch (x) { setToolsOf({ name, err: (x as Error).message }); }
  };
  return (
    <Block icon={<Server />} title="MCP servers" badge={data?.length ? <Badge tone="neutral">{data.length}</Badge> : null}
      intro="Any tracker or chat that speaks MCP (Linear, GitHub Issues, Slack...) can take tickets and run summaries. These servers never reach the testing agents; the team tests with Tripwire's own tools."
      right={<Button variant="secondary" size="sm" onClick={() => setEditing({ draft: fromServer(""), existing: false })}><Plus /> Add a server</Button>}>
      {!data ? <Skeleton className="h-16" /> : !data.length ? (
        <p className="rounded-[12px] border border-dashed border-border p-4 text-[12.5px] text-muted-foreground">No servers yet. Add one here, or under <span className="font-mono">mcp.servers</span> in tripwire.config.ts.</p>
      ) : (
        <ul className="space-y-2">
          {data.map((s) => (
            <li key={s.name} className="rounded-[12px] border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[13px] font-semibold">{s.name}</span>
                    <Badge tone="neutral">{s.source === "settings" ? "Saved here" : "tripwire.config.ts"}</Badge>
                    {s.tickets ? <Badge tone="pass">Tickets</Badge> : null}
                    {s.notify ? <Badge tone="signal">{s.notify.onFinish ? "Summary after each run" : "Summaries"}</Badge> : null}
                    {s.problem ? <Badge tone="fail">Needs a fix</Badge> : null}
                  </div>
                  <div className="mt-1 break-all font-mono text-[12px] text-muted-foreground">{s.runs}</div>
                  <div className="mt-1 text-[12px] text-muted-foreground">
                    {s.tickets ? <>Files with <span className="font-mono">{s.tickets.create}</span>{s.tickets.search ? <>, finds with <span className="font-mono">{s.tickets.search}</span></> : null}. </> : "No ticket tool picked. "}
                    {s.notify ? <>Posts with <span className="font-mono">{s.notify.tool}</span>.</> : null}
                  </div>
                  {s.problem ? <p className="mt-1 text-[12px] text-fail">{s.problem}</p> : null}
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="sm" onClick={() => void showTools(s.name)}><Wrench /> Tools</Button>
                  {s.source === "settings" ? (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => setEditing({ draft: fromServer(s.name, s.server), existing: true })}><Pencil /> Edit</Button>
                      <Tip content={`Remove ${s.name}`}><Button variant="ghost" size="icon" onClick={() => void remove(s.name)} aria-label={`Remove ${s.name}`}><Trash2 /></Button></Tip>
                    </>
                  ) : <Tip content="This one lives in tripwire.config.ts. Edit it there, or save one with the same name here to override it."><span><Button variant="ghost" size="sm" disabled><Pencil /> Edit</Button></span></Tip>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        {editing ? (
          <DialogContent wide title={editing.existing ? `Edit ${editing.draft.name}` : "Add an MCP server"} description="For tickets and run summaries. Secrets stay in .env when you write env:NAME.">
            <ServerEditor initial={editing.draft} existing={editing.existing} onClose={() => setEditing(null)}
              onSaved={(s) => { setData((all) => [...(all ?? []).filter((x) => x.name !== s.name), s]); setEditing(null); void reload(); }} />
          </DialogContent>
        ) : null}
      </Dialog>
      <Dialog open={!!toolsOf} onOpenChange={(o) => { if (!o) setToolsOf(null); }}>
        {toolsOf ? (
          <DialogContent wide title={`${toolsOf.name}: tools`} description={toolsOf.data?.runs ?? "Starting the server..."}>
            {toolsOf.err ? <Callout tone="error" title="The server did not answer">{toolsOf.err}</Callout>
              : !toolsOf.data ? <div className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Starting it and asking for its tools</div>
              : (
                <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto">
                  {toolsOf.data.tools.map((t) => (
                    <li key={t.name} className="py-2">
                      <div className="flex items-center gap-2"><span className="font-mono text-[12.5px] font-semibold">{t.name}</span>
                        {(Object.entries(toolsOf.data!.suggest) as [Purpose, { tool: string }][]).filter(([, s]) => s.tool === t.name).map(([p]) => <Badge key={p} tone="amber">{p === "create" ? "files tickets" : p === "search" ? "finds tickets" : "posts messages"}</Badge>)}
                      </div>
                      {t.description ? <p className="mt-0.5 text-[12.5px] text-muted-foreground">{t.description}</p> : null}
                    </li>
                  ))}
                </ul>
              )}
          </DialogContent>
        ) : null}
      </Dialog>
    </Block>
  );
}

// ---------- GitHub ----------

// ---------- Your AI tool (Tripwire as a connector) ----------

type ConnectorInfo = { config: string; command: string; clients: { id: string; name: string; file: string; after: string }[] };
type ConnectorCheck = { connected: boolean; reason?: string; project?: string; targets: number; tools: number; seconds: number };

function AiToolBlock() {
  const toast = useToast();
  const { data } = useApi<ConnectorInfo>("/api/connector");
  const [client, setClient] = React.useState("claude");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<ConnectorCheck | null>(null);
  const tool = data?.clients.find((c) => c.id === client) ?? data?.clients[0];
  const test = async () => {
    setBusy(true);
    try { setResult(await api<ConnectorCheck>("/api/connector/check", { method: "POST", json: {} })); }
    catch (e) { setResult({ connected: false, reason: (e as Error).message, targets: 0, tools: 0, seconds: 0 }); }
    finally { setBusy(false); }
  };
  const copy = (text: string, what: string) => { void navigator.clipboard?.writeText(text).then(() => toast({ title: `${what} copied`, tone: "success" })); };
  const steps: { title: string; body: React.ReactNode }[] = tool && data ? [
    { title: "Test the connection", body: (
      <div className="flex flex-wrap items-center gap-2">
        <SpringButton size="sm" variant="secondary" disabled={busy} onClick={() => void test()}>{busy ? <Loader2 className="animate-spin" /> : <PlugZap />} {busy ? "Testing" : "Test connection"}</SpringButton>
        {result ? (result.connected
          ? <span className="text-[12.5px] text-pass">Works. Project &quot;{result.project}&quot;, {result.targets} address{result.targets === 1 ? "" : "es"} it may test, {result.tools} tools, in {result.seconds}s.</span>
          : <span className="text-[12.5px] text-fail">Not working: {result.reason}</span>) : <span className="text-[12.5px] text-muted-foreground">Starts the connector the way your tool will. Opens no site.</span>}
      </div>
    ) },
    { title: `Add Tripwire to ${tool.name}`, body: (
      <div className="space-y-2">
        <p className="text-[12.5px] text-muted-foreground">Easiest: run this in a terminal in the Tripwire folder. It writes the settings for you and leaves other servers alone.</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-[8px] border border-border bg-secondary/60 px-2.5 py-1.5 text-[12.5px]" style={{ fontFamily: "var(--font-code)" }}>{data.command}{client === "claude" ? "" : ` --client ${client}`} --project &quot;your site&apos;s folder&quot;</code>
          <Button size="sm" variant="ghost" onClick={() => copy(`${data.command}${client === "claude" ? "" : ` --client ${client}`}`, "Command")}><ClipboardCopy /> Copy</Button>
        </div>
        <p className="text-[12.5px] text-muted-foreground">Or paste this into <span style={{ fontFamily: "var(--font-code)" }}>{tool.file}</span> in your site&apos;s folder:</p>
        <pre className="max-h-[190px] overflow-auto rounded-[10px] border border-border bg-secondary/60 p-3 text-[12px] leading-relaxed" style={{ fontFamily: "var(--font-code)" }}>{data.config}</pre>
        <Button size="sm" variant="ghost" onClick={() => copy(data.config, "Settings")}><ClipboardCopy /> Copy settings</Button>
      </div>
    ) },
    { title: "Check it from your tool", body: (
      <p className="text-[12.5px] text-muted-foreground">{tool.after} Then ask it: <span className="text-foreground">&quot;Is Tripwire connected?&quot;</span> It should answer with your project name. After that, try <span className="text-foreground">&quot;Use Tripwire to check the site and fix what it finds.&quot;</span></p>
    ) },
  ] : [];
  return (
    <Block icon={<PlugZap />} title="Your AI tool"
      badge={result?.connected ? <Badge tone="pass"><Check className="size-3" strokeWidth={3} /> Connection works</Badge> : null}
      intro="Already use Claude Code or Cursor? Connect Tripwire to it. Your tool can then check a site and read the bugs itself, using the account you already have. Tripwire calls no AI model for this."
      right={data ? <Segmented ariaLabel="Which AI tool" size="sm" value={client} onChange={setClient} options={data.clients.map((c) => ({ id: c.id, label: c.name }))} /> : null}>
      {!data ? <Skeleton className="h-[120px] rounded-[14px]" /> : (
        <ol className="space-y-4">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-border bg-secondary text-[12px] font-medium">{i + 1}</span>
              <div className="min-w-0 flex-1 space-y-1.5"><p className="text-[13.5px] font-medium">{s.title}</p>{s.body}</div>
            </li>
          ))}
        </ol>
      )}
    </Block>
  );
}

function GitHubBlock() {
  const { data } = useApi<{ tokenSet: boolean; source: string | null }>("/api/integrations/github");
  return (
    <Block icon={<GitPullRequest />} title="GitHub"
      badge={data ? (data.tokenSet ? <Badge tone="pass"><Check className="size-3" strokeWidth={3} /> Token from .env</Badge> : <Badge tone="notrun">No token</Badge>) : null}
      intro={<>PR runs read the pull request and post the verdict as a comment and a check. Locally that takes <span className="font-mono">GITHUB_TOKEN</span> in .env; in CI the Tripwire Action uses the workflow&apos;s own token.</>}
      right={<Button asChild variant="secondary" size="sm"><Link href="/pulls">Pull requests</Link></Button>} />
  );
}

export function ConnectionsBody() {
  return (
    <div className={cn("divide-y divide-border")}>
      <AiToolBlock />
      <JiraBlock />
      <McpBlock />
      <GitHubBlock />
    </div>
  );
}
