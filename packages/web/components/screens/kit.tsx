"use client";
import * as React from "react";
import { Bug, Play, Square, Zap } from "lucide-react";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@/components/ui/primitives";
import { SeverityBadge, StatusPill, TypeBadge, VerdictBadge } from "@/components/ui/status";
import { SpringButton } from "@/components/motion/spring-button";
import { SmearToggle } from "@/components/motion/smear-toggle";
import { SpringTabs, TabPanel } from "@/components/motion/spring-tabs";
import { ProgressLine } from "@/components/motion/progress-line";
import { useToast } from "@/components/motion/toast";
import { SeverityStamp, VerdictReveal } from "@/components/motion/stamps";
import { ImpactBurst } from "@/components/motion/impact-burst";
import { TripwireLine } from "@/components/motion/tripwire-line";
import { CountUp } from "@/components/motion/count-up";
import { AgentFigureDemo } from "@/components/floor/agent-figure";

const SWATCHES: [string, string][] = [
  ["Tripwire amber", "--primary"], ["Amber 200", "--amber-200"], ["Amber 700", "--amber-700"], ["Signal cyan", "--signal"], ["Violet", "--violet"],
  ["Pass", "--pass"], ["Fail", "--fail"], ["Needs review", "--review"], ["Not run", "--not-run"], ["Blocked", "--blocked"],
  ["Critical", "--sev-critical"], ["High", "--sev-high"], ["Medium", "--sev-medium"], ["Low", "--sev-low"],
  ["Background", "--background"], ["Card", "--card"], ["Popover", "--popover"], ["Border", "--border"], ["Text", "--foreground"], ["Muted text", "--muted-foreground"],
];

function Section({ title, description, children, wide }: { title: string; description?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <Card className={wide ? "lg:col-span-2" : undefined}>
      <CardHeader><CardTitle>{title}</CardTitle>{description ? <CardDescription>{description}</CardDescription> : null}</CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function KitScreen() {
  const toast = useToast();
  const [on, setOn] = React.useState(true);
  const [off, setOff] = React.useState(false);
  const [tab, setTab] = React.useState("overview");
  const [progress, setProgress] = React.useState(0.42);
  const [verdict, setVerdict] = React.useState(0);
  const [stampKey, setStampKey] = React.useState(0);
  const [snap, setSnap] = React.useState<{ k: number; at: number }>({ k: 0, at: 0.5 });
  const [bursts, setBursts] = React.useState<{ id: number; x: number; y: number }[]>([]);
  const [count, setCount] = React.useState(1287);
  const verdicts = ["Ready", "Ready with risks", "Not ready", "Incomplete"];

  return (
    <Page>
      <PageHeader title="UI kit" description="Every token and motion component the dashboard uses. Each animation has a reduced-motion fallback: turn on Reduce motion in your system settings to see it." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Colour tokens" description="From brand/tokens. Amber is the line, cyan is a handoff, status and severity colours never change meaning.">
          <div className="grid grid-cols-5 gap-3">
            {SWATCHES.map(([name, v]) => (
              <div key={v} className="flex flex-col gap-1.5">
                <div className="h-11 rounded-[10px] border border-border" style={{ background: `var(${v})` }} />
                <div className="text-[11.5px] leading-tight">{name}<br /><span className="font-mono text-[10.5px] text-muted-foreground">{v}</span></div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Type" description="Poppins for headings and big numbers, Figtree for UI, JetBrains Mono for logs and selectors.">
          <div className="space-y-2">
            <div className="font-display text-[34px] font-bold leading-none">Pay button made two bookings.</div>
            <div className="font-display text-xl font-semibold">Fix before release.</div>
            <p className="text-sm text-muted-foreground">Body text is Figtree 14px. Short sentences, plain words, no em dashes.</p>
            <code className="block rounded-lg bg-secondary px-3 py-2 font-mono text-[12.5px]">page.getByRole(&quot;button&quot;, {"{"} name: &quot;Pay&quot; {"}"})</code>
          </div>
        </Section>

        <Section title="Tripwire line" description="The brand motif. Click it to trip it: the wire snaps, recoils, flashes and springs back taut.">
          <button type="button" className="block w-full cursor-crosshair rounded-xl border border-dashed border-border px-2 py-6"
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setSnap((s) => ({ k: s.k + 1, at: (e.clientX - r.left) / r.width })); }}>
            <TripwireLine height={60} snapKey={snap.k || undefined} snapAt={snap.at} />
          </button>
        </Section>

        <Section title="Buttons" description="Squash on press, overshoot on release. Burst on confirm. Destructive actions arm first, then fire on the second press.">
          <div className="flex flex-wrap items-center gap-3">
            <SpringButton burst><Zap /> Confirm bug</SpringButton>
            <SpringButton variant="secondary">Secondary</SpringButton>
            <SpringButton variant="outline">Outline</SpringButton>
            <SpringButton variant="ghost">Ghost</SpringButton>
            <SpringButton variant="danger" confirm={<><Square className="fill-current" /> Press again to stop</>} onClick={() => toast({ title: "Run stopped", body: "Every agent and browser closed.", tone: "info" })}><Square /> Stop run</SpringButton>
            <Button variant="link">Plain link button</Button>
          </div>
        </Section>

        <Section title="Smear toggle and spring tabs">
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap gap-6">
              <SmearToggle checked={on} onChange={setOn} label="Free mode (local models)" />
              <SmearToggle checked={off} onChange={setOff} label="Headed browsers" />
              <SmearToggle checked disabled onChange={() => {}} label="Disabled" />
            </div>
            <SpringTabs value={tab} onChange={setTab} tabs={[{ id: "overview", label: "Overview" }, { id: "team", label: "Team", count: 17 }, { id: "coverage", label: "Coverage" }, { id: "cost", label: "Cost" }]} />
            <TabPanel id={tab} value={tab} className="text-sm text-muted-foreground">Panel for <b className="text-foreground">{tab}</b>. Use the arrow keys to move between tabs.</TabPanel>
          </div>
        </Section>

        <Section title="Progress line" description="Taut line with a spark on the leading edge. Drag the slider.">
          <div className="space-y-5">
            <ProgressLine value={progress} label="Budget used" />
            <input type="range" min={0} max={100} value={Math.round(progress * 100)} onChange={(e) => setProgress(Number(e.target.value) / 100)} className="w-full accent-[var(--primary)]" aria-label="Progress" />
            <ProgressLine label="Working" />
            <div className="grid grid-cols-3 gap-3"><ProgressLine value={0.9} tone="pass" /><ProgressLine value={0.6} tone="signal" /><ProgressLine value={0.3} tone="fail" /></div>
          </div>
        </Section>

        <Section title="Streak toasts">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => toast({ title: "Run started", body: "The Lead is reading the brief.", tone: "info" })}>Info</Button>
            <Button variant="secondary" onClick={() => toast({ title: "Settings saved", tone: "success" })}>Success</Button>
            <Button variant="secondary" onClick={() => toast({ title: "No API key for anthropic", body: "Add one in Settings or turn on Free mode.", tone: "error" })}>Error</Button>
            <Button variant="secondary" onClick={() => toast({ title: "Tripwire! F-004 is Critical", body: "Partial cancel refunds the whole booking.", tone: "bug" })}><Bug /> Bug</Button>
          </div>
        </Section>

        <Section title="Severity stamps" description="They slam down when a bug is confirmed.">
          <div className="flex flex-wrap items-center gap-5" key={stampKey}>
            {["Critical", "High", "Medium", "Low"].map((s) => <SeverityStamp key={s} severity={s} size="lg" />)}
            <Button variant="ghost" size="sm" onClick={() => setStampKey((k) => k + 1)}><Play /> Again</Button>
          </div>
        </Section>

        <Section title="Verdict reveal">
          <VerdictReveal replayKey={verdict} verdict={verdicts[verdict % verdicts.length]} detail="Three Critical bugs block release: refunds, double booking and a checkout that charges twice." />
          <Button className="mt-3" variant="ghost" size="sm" onClick={() => setVerdict((v) => v + 1)}><Play /> Next verdict</Button>
        </Section>

        <Section title="Impact burst" description="Click anywhere in the box.">
          <div className="relative h-40 cursor-pointer overflow-hidden rounded-xl border border-dashed border-border bg-secondary/40"
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setBursts((b) => [...b, { id: Date.now(), x: e.clientX - r.left, y: e.clientY - r.top }]); }}>
            {bursts.map((b) => <ImpactBurst key={b.id} x={b.x} y={b.y} onDone={() => setBursts((all) => all.filter((x) => x.id !== b.id))} />)}
          </div>
        </Section>

        <Section title="Numbers, badges and status">
          <div className="space-y-4">
            <div className="flex items-baseline gap-3">
              <span className="font-display text-4xl font-bold"><CountUp value={count} /></span>
              <span className="text-sm text-muted-foreground">tokens</span>
              <Button variant="ghost" size="sm" onClick={() => setCount((c) => c + Math.round(Math.random() * 9000))}>Add some</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <StatusPill status="running" /><StatusPill status="finished" /><StatusPill status="stopped" /><StatusPill status="interrupted" />
              <VerdictBadge verdict="Ready" /><VerdictBadge verdict="Ready with risks" /><VerdictBadge verdict="Not ready" />
              <TypeBadge type="bug" /><TypeBadge type="needs_review" /><TypeBadge type="observation" />
              <SeverityBadge severity="Critical" /><SeverityBadge severity="High" /><SeverityBadge severity="Medium" /><SeverityBadge severity="Low" />
              <Badge tone="amber">amber</Badge><Badge tone="signal">handoff</Badge><Badge tone="blocked">Blocked</Badge>
            </div>
            <Input placeholder="Input field" />
          </div>
        </Section>

        <Section wide title="QA Floor characters" description="Original agent figures. Each team role has its own colour; the bubble shows what it is doing.">
          <AgentFigureDemo />
        </Section>
      </div>
    </Page>
  );
}
