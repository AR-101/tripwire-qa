"use client";
// Add or edit a project. Adding one needs both confirmations: the data notice, and that you
// own the product or have permission to test it. Passwords go to the server once and are
// stored encrypted; editing never shows them (leave blank to keep the saved one).
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileUp, Plus, ShieldAlert, X } from "lucide-react";
import type { Project } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { DataNotice } from "@/components/shell/data-notice";
import { Button } from "@/components/ui/button";
import { Callout, Card, Checkbox, Empty, Field, Input, Select, Skeleton, SubHead, Textarea } from "@/components/ui/primitives";
import { SpringButton } from "@/components/motion/spring-button";
import { useToast } from "@/components/motion/toast";

type Env = "staging" | "preview" | "production";
interface Account { role: string; email: string; password: string; saved?: boolean }
interface State {
  name: string;
  targets: { url: string; env: Env }[];
  environment: Env;
  accounts: Account[];
  repoUrl: string;
  flows: string;
  requirements: string;
  requirementsFrom: string | null;
  budgetUsd: string;
  rateLimit: string;
  notice: boolean;
  permission: boolean;
}

const EMPTY: State = {
  name: "", targets: [{ url: "", env: "staging" }], environment: "staging", accounts: [], repoUrl: "", flows: "",
  requirements: "", requirementsFrom: null, budgetUsd: "", rateLimit: "", notice: false, permission: false,
};

const fromProject = (p: Project): State => ({
  ...EMPTY,
  name: p.name,
  targets: p.targets.map((t) => ({ url: t.url, env: (t.env as Env) ?? "staging" })),
  environment: (p.environment as Env) ?? "staging",
  accounts: p.testAccounts.map((a) => ({ role: a.role, email: a.email, password: "", saved: true })),
  repoUrl: p.repoUrl ?? "",
  flows: p.criticalFlows.join("\n"),
  budgetUsd: p.budgetUsd ? String(p.budgetUsd) : "",
  rateLimit: p.rateLimitPerSecond ? String(p.rateLimitPerSecond) : "",
});

function problems(s: State, editing: boolean) {
  const out: Record<string, string> = {};
  if (!s.name.trim()) out.name = "Give it a name you will recognise.";
  s.targets.forEach((t, i) => {
    if (!/^https?:\/\/\S+$/i.test(t.url.trim())) out[`target${i}`] = "Start with http:// or https://";
  });
  s.accounts.forEach((a, i) => {
    if (!a.role.trim() || !a.email.trim()) out[`account${i}`] = "Each account needs a role and an email or username.";
    else if (!a.password && !(editing && a.saved)) out[`account${i}`] = "Add the password for this account.";
  });
  if (s.budgetUsd && !(Number(s.budgetUsd) >= 0.05 && Number(s.budgetUsd) <= 100)) out.budgetUsd = "Between $0.05 and $100.";
  if (s.rateLimit && !(Number.isInteger(Number(s.rateLimit)) && Number(s.rateLimit) >= 1 && Number(s.rateLimit) <= 50)) out.rateLimit = "A whole number from 1 to 50.";
  return out;
}

export function ProjectFormScreen({ id }: { id?: string }) {
  const editing = !!id;
  const router = useRouter();
  const toast = useToast();
  const { data: existing, error: loadError } = useApi<Project>(id ? `/api/projects/${id}` : null);
  const [s, setS] = React.useState<State>(EMPTY);
  const [loaded, setLoaded] = React.useState(!editing);
  const [touched, setTouched] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (existing && !loaded) { setS(fromProject(existing)); setLoaded(true); }
  }, [existing, loaded]);

  const set = <K extends keyof State>(k: K, v: State[K]) => setS((p) => ({ ...p, [k]: v }));
  const errs = problems(s, editing);
  const prod = s.environment === "production" || s.targets.some((t) => t.env === "production");
  const canSubmit = !Object.keys(errs).length && (editing || (s.notice && s.permission));

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 400_000) { toast({ title: "That file is big", body: "Keep requirements under about 200,000 characters.", tone: "error" }); return; }
    const text = await f.text();
    setS((p) => ({ ...p, requirements: text.slice(0, 200_000), requirementsFrom: f.name }));
  };

  const submit = async () => {
    setTouched(true);
    setServerError(null);
    if (!canSubmit) return;
    setSaving(true);
    const body = {
      name: s.name.trim(),
      targets: s.targets.map((t) => ({ url: t.url.trim(), env: t.env })),
      environment: s.environment,
      testAccounts: s.accounts.map((a) => ({ role: a.role.trim(), email: a.email.trim(), password: a.password })),
      repoUrl: s.repoUrl.trim(),
      criticalFlows: s.flows.split("\n").map((l) => l.replace(/^[-*\d.)\s]+/, "").trim()).filter(Boolean),
      ...(s.requirements.trim() ? { requirements: s.requirements } : {}),
      ...(s.budgetUsd ? { budgetUsd: Number(s.budgetUsd) } : {}),
      ...(s.rateLimit ? { rateLimitPerSecond: Number(s.rateLimit) } : {}),
      ...(editing ? {} : { noticeAccepted: s.notice, permissionConfirmed: s.permission }),
    };
    try {
      const p = await api<Project>(editing ? `/api/projects/${id}` : "/api/projects", { method: editing ? "PUT" : "POST", json: body });
      toast({ title: editing ? "Saved" : "Project added", body: editing ? `${p.name} is up to date.` : `${p.name} is ready. Start a run whenever you like.`, tone: "success" });
      router.push(`/projects/${p.id}`);
    } catch (e) {
      setSaving(false);
      setServerError((e as Error).message);
    }
  };

  if (editing && loadError && !existing) return <Page><Empty title="That project is not here" action={<Button asChild variant="secondary"><Link href="/">Back to projects</Link></Button>}>{loadError}</Empty></Page>;
  if (editing && !loaded) return <Page><Skeleton className="mb-6 h-16 w-1/2" /><Skeleton className="h-[480px] rounded-[22px]" /></Page>;
  if (editing && existing?.source === "config") {
    return (
      <Page>
        <PageHeader back={<Link href={`/projects/${id}`} className="hover:text-foreground">{existing.name}</Link>} title="Edit project" />
        <Callout tone="info" title="Edit tripwire.config.ts instead">This project is read from that file, so changes made here would be overwritten. The dashboard picks up file changes on its own.</Callout>
      </Page>
    );
  }

  const err = (k: string) => (touched ? errs[k] : undefined);

  return (
    <Page wide>
      <PageHeader back={editing ? <Link href={`/projects/${id}`} className="hover:text-foreground">{existing?.name}</Link> : <Link href="/" className="hover:text-foreground">Projects</Link>}
        title={editing ? "Edit project" : "Add a project"}
        description={editing ? "Change what the team tests and how. Saved passwords stay as they are unless you type a new one." : "Tell the team what to test. Only add sites you own or have written permission to test."} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <Card className="space-y-4 p-5">
            <SubHead>The basics</SubHead>
            <Field label="Name" error={err("name")}>
              <Input value={s.name} onChange={(e) => set("name", e.target.value)} placeholder="Courtside staging" maxLength={80} autoFocus={!editing} />
            </Field>
            <Field label="Environment" hint="Production runs stay read-only: agents look, they never buy, delete or exploit.">
              <Select value={s.environment} onChange={(e) => set("environment", e.target.value as Env)} className="max-w-xs">
                <option value="staging">Staging</option>
                <option value="preview">Preview</option>
                <option value="production">Production</option>
              </Select>
            </Field>
          </Card>

          <Card className="space-y-3 p-5">
            <SubHead right={`${s.targets.length} of 10`}>Targets</SubHead>
            <p className="-mt-1 text-[12.5px] text-muted-foreground">The allowlist. Agents can visit these addresses and nothing else; the engine blocks every other host.</p>
            {s.targets.map((t, i) => (
              <div key={i}>
                <div className="flex gap-2">
                  <Input aria-label={`Target ${i + 1} URL`} value={t.url} placeholder="https://staging.example.com" className="font-mono text-[13px]"
                    onChange={(e) => set("targets", s.targets.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
                  <Select aria-label={`Target ${i + 1} environment`} value={t.env} className="w-[140px] shrink-0"
                    onChange={(e) => set("targets", s.targets.map((x, j) => (j === i ? { ...x, env: e.target.value as Env } : x)))}>
                    <option value="staging">Staging</option>
                    <option value="preview">Preview</option>
                    <option value="production">Production</option>
                  </Select>
                  <Button variant="ghost" size="icon" aria-label={`Remove target ${i + 1}`} disabled={s.targets.length === 1}
                    onClick={() => set("targets", s.targets.filter((_, j) => j !== i))}><X /></Button>
                </div>
                {err(`target${i}`) ? <p className="mt-1 text-[12px] text-fail">{err(`target${i}`)}</p> : null}
              </div>
            ))}
            <Button variant="outline" size="sm" disabled={s.targets.length >= 10} onClick={() => set("targets", [...s.targets, { url: "", env: s.environment }])}><Plus /> Add a target</Button>
            {prod ? (
              <Callout tone="warn" icon={<AlertTriangle />} title="Production target">
                Tripwire treats production as look-but-don&apos;t-touch: no real orders, no deletes, no exploiting what it finds. Staging gives the team more room to play.
              </Callout>
            ) : null}
          </Card>

          <Card className="space-y-3 p-5">
            <SubHead right={`${s.accounts.length} of 10`}>Test accounts</SubHead>
            <p className="-mt-1 text-[12.5px] text-muted-foreground">Accounts made for testing, never real customers. Passwords are encrypted on this computer and never shown again.</p>
            {s.accounts.map((a, i) => (
              <div key={i}>
                <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] gap-2">
                  <Input aria-label={`Account ${i + 1} role`} value={a.role} placeholder="Role (Admin, Buyer...)"
                    onChange={(e) => set("accounts", s.accounts.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))} />
                  <Input aria-label={`Account ${i + 1} email or username`} value={a.email} placeholder="tester@example.com" autoComplete="off"
                    onChange={(e) => set("accounts", s.accounts.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} />
                  <Input aria-label={`Account ${i + 1} password`} type="password" value={a.password} autoComplete="new-password"
                    placeholder={a.saved ? "Saved (leave blank to keep)" : "Password"}
                    onChange={(e) => set("accounts", s.accounts.map((x, j) => (j === i ? { ...x, password: e.target.value } : x)))} />
                  <Button variant="ghost" size="icon" aria-label={`Remove account ${i + 1}`} onClick={() => set("accounts", s.accounts.filter((_, j) => j !== i))}><X /></Button>
                </div>
                {err(`account${i}`) ? <p className="mt-1 text-[12px] text-fail">{err(`account${i}`)}</p> : null}
              </div>
            ))}
            <Button variant="outline" size="sm" disabled={s.accounts.length >= 10} onClick={() => set("accounts", [...s.accounts, { role: "", email: "", password: "" }])}><Plus /> Add an account</Button>
          </Card>

          <Card className="space-y-4 p-5">
            <SubHead>What matters most</SubHead>
            <Field label="Critical flows" hint="One per line. The Lead tests these first and hardest.">
              <Textarea rows={5} value={s.flows} onChange={(e) => set("flows", e.target.value)} placeholder={"sign up\nlog in\ncheck out and pay"} />
            </Field>
            <Field label="Requirements" hint={s.requirementsFrom ? `From ${s.requirementsFrom}. Agents judge expected behavior against this.` : editing && existing?.hasRequirements && !s.requirements ? "Already uploaded. Add a new file or paste text to replace them." : "Optional. Paste or upload a spec, user stories or acceptance criteria (.md or .txt)."}>
              <Textarea rows={5} value={s.requirements} onChange={(e) => setS((p) => ({ ...p, requirements: e.target.value, requirementsFrom: null }))} placeholder="Refunds are pro-rated per slot. A booking can be cancelled up to 2 hours before..." />
              <div className="mt-2">
                <input ref={fileRef} type="file" accept=".md,.markdown,.txt,text/plain,text/markdown" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}><FileUp /> Upload a file</Button>
              </div>
            </Field>
            <Field label="Repository" hint="Optional. Lets the Fix Guide point at likely files and lines.">
              <Input value={s.repoUrl} onChange={(e) => set("repoUrl", e.target.value)} placeholder="https://github.com/you/app or D:/code/app" className="font-mono text-[13px]" />
            </Field>
          </Card>

          <Card className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Default budget per run (USD)" error={err("budgetUsd")} hint="Leave blank to use the default from Settings.">
              <Input type="number" inputMode="decimal" min={0.05} max={100} step={0.05} value={s.budgetUsd} onChange={(e) => set("budgetUsd", e.target.value)} placeholder="2.00" />
            </Field>
            <Field label="Rate limit (requests per second)" error={err("rateLimit")} hint="Be kind to small servers. Blank uses Settings.">
              <Input type="number" inputMode="numeric" min={1} max={50} step={1} value={s.rateLimit} onChange={(e) => set("rateLimit", e.target.value)} placeholder="5" />
            </Field>
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-6">
          {!editing ? <DataNotice /> : null}
          <Card className="space-y-4 p-5">
            {!editing ? (
              <>
                <Checkbox checked={s.notice} onChange={(v) => set("notice", v)} label="I have read the data notice"
                  description="Page content goes to the AI provider picked for each run, or stays here in Free mode." />
                <Checkbox checked={s.permission} onChange={(v) => set("permission", v)} label="I own this product or have permission to test it"
                  description="Tripwire only tests sites you are allowed to test." />
                {touched && (!s.notice || !s.permission) ? <p className="flex items-center gap-1.5 text-[12.5px] text-fail"><ShieldAlert className="size-3.5" /> Both boxes need a tick before the team can start.</p> : null}
              </>
            ) : null}
            {serverError ? <Callout tone="error" title={editing ? "Not saved" : "Not added"}>{serverError}</Callout> : null}
            {touched && Object.keys(errs).length ? <p className="text-[12.5px] text-fail">A few fields need a look first.</p> : null}
            <div className="flex items-center justify-end gap-2">
              <Button asChild variant="ghost"><Link href={editing ? `/projects/${id}` : "/"}>Cancel</Link></Button>
              <SpringButton burst disabled={saving} onClick={() => void submit()} className={cn(!canSubmit && "opacity-70")}>
                {saving ? "Saving" : editing ? "Save changes" : "Add project"}
              </SpringButton>
            </div>
          </Card>
        </div>
      </div>
    </Page>
  );
}
