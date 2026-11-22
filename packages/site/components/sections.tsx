"use client";
// Every section of the page. Each has one motion beat that plays once when it scrolls into view.
// Reduced motion: MotionConfig (in page-shell) drops the movement and shows each beat's final frame.
import * as React from "react";
import { motion, useInView } from "framer-motion";
import { Check, ClipboardCopy, Film, GitPullRequest, Image as ImageIcon, ListOrdered, Play, RotateCcw, ShieldCheck, Wrench, X } from "lucide-react";
import { SeatedBot } from "@/components/floor/agent-figure";
import { roleOf } from "@/components/floor/roles";
import { CountUp } from "@/components/motion/count-up";
import { SeverityStamp } from "@/components/motion/stamps";
import { TripwireLine } from "@/components/motion/tripwire-line";
import { buttonVariants } from "@/components/ui/button";
import { useReducedMotion } from "@/lib/reduced-motion";
import { HeroFloor } from "./hero-floor";
import { LINKS, TEAM } from "./site";

const once = { once: true, amount: 0.35 } as const;
const rise = { hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0 } };

function Section({ id, eyebrow, title, children, visual, flip }: { id: string; eyebrow: string; title: string; children: React.ReactNode; visual: React.ReactNode; flip?: boolean }) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-border/60 py-16 sm:py-24">
      <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:gap-16">
        <motion.div variants={rise} initial="hidden" whileInView="show" viewport={once} transition={{ type: "spring", stiffness: 140, damping: 20 }} className={flip ? "min-w-0 lg:order-2" : "min-w-0"}>
          <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-accent-text">{eyebrow}</p>
          <h2 className="mt-3 text-[30px] font-semibold leading-[1.12] sm:text-[40px]">{title}</h2>
          <div className="mt-5 max-w-[34rem] space-y-4 text-[16.5px] leading-relaxed text-muted-foreground">{children}</div>
        </motion.div>
        <div className={flip ? "min-w-0 lg:order-1" : "min-w-0"}>{visual}</div>
      </div>
    </section>
  );
}

const Panel = ({ className = "", children, ...rest }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={`rounded-[18px] border border-border bg-card p-5 shadow-xl shadow-black/10 sm:p-6 ${className}`} {...rest}>{children}</div>
);
const SampleTag = () => <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">Sample</span>;

// ---------- hero ----------

export function Hero() {
  const [lap, setLap] = React.useState(0);
  const floor = React.useRef<HTMLDivElement>(null);
  const replay = () => { setLap((n) => n + 1); floor.current?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  return (
    <section id="top" className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[-180px] mx-auto h-[420px] max-w-[900px] rounded-full bg-primary/15 blur-[120px]" />
      <div className="relative mx-auto max-w-[1240px] px-4 pb-14 pt-12 text-center sm:px-6 sm:pt-20">
        <motion.h1 initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 120, damping: 18 }}
          className="mx-auto text-[44px] font-bold leading-[1.02] tracking-tight sm:text-[76px]">
          No evidence,<br /><span className="text-accent-text">no bug.</span>
        </motion.h1>
        <p className="mx-auto mt-5 max-w-[40rem] text-[17px] leading-relaxed text-muted-foreground sm:text-[19px]">
          An open-source AI QA team that tests your product, tries to break it, and proves every bug it finds. Everything is stored on your computer.
        </p>
        <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <a href="#start" className={buttonVariants({ size: "lg" })}>Start in three commands</a>
          <button type="button" onClick={replay} className={buttonVariants({ size: "lg", variant: "secondary" })}><RotateCcw className="size-4" /> Replay a real run</button>
        </div>
        <p className="mt-4 text-[13px] text-muted-foreground">Only test products you own or have written permission to test.</p>

        <div ref={floor} className="mx-auto mt-10 max-w-[1120px] text-left">
          <HeroFloor lap={lap} force={lap > 0} />
          <p className="mt-3 text-center text-[13px] text-muted-foreground">
            Replay of a real run on the demo app, sped up and looped. Each desk is an agent. The amber wire snaps when a bug is confirmed. The full run cost $3.33.
          </p>
        </div>
      </div>
    </section>
  );
}

// ---------- 1. how it works ----------

const STEPS = [["Plan", "The Lead reads the map and assigns the team."], ["Test", "Specialists use your app in a real browser."], ["Re-check", "The Reviewer reproduces every bug."], ["Report", "HTML, PDF, bug files and tickets."]] as const;

export function HowItWorks() {
  return (
    <Section id="how" eyebrow="How it works" title="Give it a URL. Get proof back." visual={
      <Panel>
        <motion.ol initial="hidden" whileInView="show" viewport={once} transition={{ staggerChildren: 0.28 }} className="relative grid gap-3 sm:grid-cols-4">
          <motion.div aria-hidden variants={{ hidden: { scaleX: 0 }, show: { scaleX: 1 } }} transition={{ duration: 1.1, ease: "easeInOut" }}
            className="absolute left-4 right-4 top-[22px] hidden h-[2px] origin-left bg-primary/70 sm:block" />
          {STEPS.map(([name, what], i) => (
            <motion.li key={name} variants={{ hidden: { opacity: 0.25, y: 8 }, show: { opacity: 1, y: 0 } }} className="relative">
              <span className="relative z-10 grid size-11 place-items-center rounded-full border border-primary/60 bg-background font-mono text-[13px] text-accent-text">{i + 1}</span>
              <p className="mt-3 font-display text-[16px] font-semibold">{name}</p>
              <p className="mt-1 text-[13.5px] leading-snug text-muted-foreground">{what}</p>
            </motion.li>
          ))}
        </motion.ol>
      </Panel>
    }>
      <p>The Lead plans the run and spawns specialists. Recon maps your app first, using REA (open source). The rest test it, then try to break it.</p>
      <p>A Reviewer re-checks every bug. The Report agent writes HTML and PDF reports plus a handoff zip. Bugs go to Jira or any MCP tracker, without duplicates.</p>
    </Section>
  );
}

// ---------- 2. evidence ----------

const SLOTS = [
  [ImageIcon, "Screenshots", "2 screenshots of the form before and after"],
  [Film, "Video clip", "A trimmed clip of the moment it broke"],
  [ListOrdered, "Steps", "1. Open sign-up. 2. Leave email empty. 3. Press Create account."],
  [X, "Expected vs actual", "Expected an error and no account. The form submitted."],
  [Wrench, "Fix Guide", "Where to look: the email check on the sign-up form. Confidence: high. Retest: repeat the three steps."],
] as const;

export function Evidence() {
  return (
    <Section id="proof" flip eyebrow="Evidence and Fix Guide" title="Every bug brings its receipts" visual={
      <Panel>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[12.5px] text-muted-foreground">F-012</span>
          <SeverityStamp severity="High" text="High" size="sm" animate={false} />
          <span className="ml-auto"><SampleTag /></span>
        </div>
        <p className="mt-3 font-display text-[19px] font-semibold leading-snug">Sign-up form accepts an empty email</p>
        <motion.ul initial="hidden" whileInView="show" viewport={once} transition={{ staggerChildren: 0.22, delayChildren: 0.15 }} className="mt-4 space-y-2">
          {SLOTS.map(([Icon, name, text]) => (
            <motion.li key={name} variants={{ hidden: { opacity: 0, x: -14 }, show: { opacity: 1, x: 0 } }} className="flex gap-3 rounded-[12px] border border-border bg-secondary/40 p-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-accent-text" />
              <div><p className="text-[13px] font-medium">{name}</p><p className="text-[13px] leading-snug text-muted-foreground">{text}</p></div>
            </motion.li>
          ))}
        </motion.ul>
        <p className="mt-4 flex items-center gap-1.5 text-[12.5px] text-pass"><Check className="size-4" /> Re-checked by the Reviewer</p>
      </Panel>
    }>
      <p>A bug only counts with tool evidence: screenshots, a trimmed video clip, steps to reproduce, and expected vs actual.</p>
      <p>Each one ships with a Fix Guide: where to look, a confidence level, and how to retest. A Reviewer re-checks it first. If the evidence is missing, the bug is not in your report.</p>
    </Section>
  );
}

// ---------- 3. the team ----------

export function Team() {
  return (
    <Section id="team" eyebrow="The agent team" title="Meet the team. Edit the team." visual={
      <Panel>
        <motion.ul initial="hidden" whileInView="show" viewport={{ once: true, amount: 0.2 }} transition={{ staggerChildren: 0.06 }} className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-6">
          {TEAM.map((type, i) => {
            const r = roleOf(type);
            return (
              <motion.li key={type} variants={{ hidden: { opacity: 0, y: 12, scale: 0.9 }, show: { opacity: 1, y: 0, scale: 1 } }} transition={{ type: "spring", stiffness: 260, damping: 18 }} className="flex flex-col items-center text-center">
                <svg viewBox="-34 -70 68 78" className="h-[70px] w-[62px]" aria-hidden><SeatedBot color={r.color} activity={i % 3 === 0 ? "testing" : "thinking"} lead={type === "lead"} phase={i} /><rect x={-30} y={-2} width={60} height={8} rx={3} fill="var(--border)" /></svg>
                <span className="mt-1 text-[12px] font-medium leading-tight" title={r.label}>{r.short}</span>
              </motion.li>
            );
          })}
        </motion.ul>
      </Panel>
    }>
      <p>A Lead plans. A Reviewer re-checks. A Report agent writes it up. Between them, 14 specialists, from Recon and Smoke to Payments, Accessibility and Security hygiene.</p>
      <p>Each one follows a playbook in plain Markdown. Disagree with one? Edit it. <a className="text-accent-text underline-offset-4 hover:underline" href={LINKS.playbooks}>Read the playbooks</a>.</p>
    </Section>
  );
}

// ---------- 4. pull requests ----------

export function PullRequests() {
  return (
    <Section id="prs" flip eyebrow="Pull requests" title="PASS, WARN or FAIL on every PR" visual={
      <Panel>
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground"><GitPullRequest className="size-4" /> Tripwire QA commented <span className="ml-auto"><SampleTag /></span></div>
        <div className="mt-3 overflow-x-auto rounded-[10px] border border-border bg-background p-3 font-mono text-[12px] leading-relaxed">
          <motion.div initial={{ backgroundColor: "rgba(239,68,68,0)" }} whileInView={{ backgroundColor: "rgba(239,68,68,.14)" }} viewport={once} transition={{ delay: 0.2 }} className="whitespace-pre rounded px-1 text-fail">- if (!email) return showError()</motion.div>
          <motion.div initial={{ backgroundColor: "rgba(34,197,94,0)" }} whileInView={{ backgroundColor: "rgba(34,197,94,.14)" }} viewport={once} transition={{ delay: 0.45 }} className="whitespace-pre rounded px-1 text-pass">+ submit(form)</motion.div>
        </div>
        <motion.div initial="hidden" whileInView="show" viewport={once} transition={{ staggerChildren: 0.16, delayChildren: 0.7 }} className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-muted-foreground">Change Impact picked</span>
          {["forms", "functional", "regression"].map((t) => (
            <motion.span key={t} variants={{ hidden: { opacity: 0, x: 16 }, show: { opacity: 1, x: 0 } }} className="rounded-full border px-2.5 py-0.5 text-[12.5px]" style={{ borderColor: roleOf(t).color, color: roleOf(t).color }}>{roleOf(t).label}</motion.span>
          ))}
        </motion.div>
        <ul className="mt-4 space-y-1.5 text-[14px]">
          <li>1 new bug confirmed, with evidence.</li>
          <li className="text-muted-foreground">1 bug also found on the base branch. It was there before this PR, so it does not count.</li>
        </ul>
        <motion.div initial={{ opacity: 0, scale: 1.6, rotate: -14 }} whileInView={{ opacity: 1, scale: 1, rotate: -6 }} viewport={once} transition={{ delay: 1.35, type: "spring", stiffness: 300, damping: 14 }} className="mt-5 inline-block">
          <SeverityStamp severity="Critical" text="FAIL" size="lg" animate={false} />
        </motion.div>
      </Panel>
    }>
      <p>Add the GitHub Action. A Change Impact agent reads the diff and picks only the agents that change needs.</p>
      <p>Every bug is re-checked on the base branch, so old bugs do not fail your PR. You get one verdict as a PR comment and a check.</p>
      <p><a className={buttonVariants({ variant: "secondary" })} href={LINKS.prTesting}>Set up PR checks</a></p>
    </Section>
  );
}

// ---------- 5. safety ----------

export function Safety() {
  const draw = (delay: number) => ({ initial: { pathLength: 0 }, whileInView: { pathLength: 1 }, viewport: once, transition: { duration: 0.7, delay, ease: "easeInOut" as const } });
  return (
    <Section id="safety" eyebrow="Privacy and safety" title="Your machine. Your rules. Hard limits." visual={
      <Panel>
        <svg viewBox="0 0 440 250" className="w-full" role="img" aria-label="Two connections leave your computer: one to the site under test and one to the AI provider you chose. A third, to a URL that is not on the allowlist, is blocked.">
          <rect x="16" y="86" width="128" height="78" rx="12" fill="var(--secondary)" stroke="var(--border)" />
          <text x="80" y="121" textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--foreground)">Your computer</text>
          <text x="80" y="141" textAnchor="middle" fontSize="11" fill="var(--muted-foreground)">runs, evidence, reports</text>
          {[["Site under test", 28, "var(--pass)"], ["AI provider you chose", 104, "var(--pass)"]].map(([label, y, c], i) => (
            <g key={label as string}>
              <motion.path d={`M144 ${i ? 132 : 112} C 220 ${i ? 132 : 112}, 220 ${(y as number) + 21}, 290 ${(y as number) + 21}`} fill="none" stroke={c as string} strokeWidth="2" {...draw(0.2 + i * 0.5)} />
              <rect x="290" y={y as number} width="136" height="42" rx="10" fill="var(--secondary)" stroke="var(--border)" />
              <text x="358" y={(y as number) + 26} textAnchor="middle" fontSize="12" fill="var(--foreground)">{label}</text>
            </g>
          ))}
          <motion.path d="M144 150 C 190 150, 196 206, 232 206" fill="none" stroke="var(--fail)" strokeWidth="2" strokeDasharray="5 5" {...draw(1.3)} />
          <motion.g initial={{ opacity: 0, scale: 0.4 }} whileInView={{ opacity: 1, scale: 1 }} viewport={once} transition={{ delay: 1.9, type: "spring", stiffness: 300, damping: 14 }} style={{ transformOrigin: "244px 206px" }}>
            <rect x="232" y="186" width="6" height="40" rx="3" fill="var(--fail)" />
            <text x="246" y="182" fontSize="10.5" fill="var(--fail)" fontFamily="var(--font-mono)">allowlist</text>
          </motion.g>
          <rect x="290" y="185" width="136" height="42" rx="10" fill="none" stroke="var(--border)" strokeDasharray="4 4" />
          <text x="358" y="211" textAnchor="middle" fontSize="12" fill="var(--muted-foreground)">Any other URL</text>
        </svg>
        <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><ShieldCheck className="size-4 text-pass" /> Enforced in code, on every request.</p>
      </Panel>
    }>
      <p>Tripwire only opens URLs on your allowlist. On production it makes no payments, no deletes and no sends. Security issues are observed, never exploited.</p>
      <p>Everything is stored on your computer. The only outbound traffic goes to the site under test and the AI provider you chose. <a className="text-accent-text underline-offset-4 hover:underline" href={LINKS.safety}>The details</a>.</p>
    </Section>
  );
}

// ---------- 6. cost ----------

function Money({ value, start }: { value: number; start: boolean }) {
  return <CountUp key={String(start)} value={start ? value : 0} format={(n) => `$${n.toFixed(2)}`} className="tabular font-display text-[40px] font-bold leading-none" />;
}

export function Cost() {
  const ref = React.useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.5 });
  const reduce = useReducedMotion();
  const start = seen || reduce;
  return (
    <Section id="cost" flip eyebrow="Cost" title="What a run actually costs" visual={
      <div ref={ref} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[[3.33, "Full run", "strong model leads, cheap models test"], [0.37, "Smoke run", "the quick pass"], [0, "Local models", "through Ollama, on your hardware"]].map(([v, name, note]) => (
          <Panel key={name as string} className="!p-5">
            <Money value={v as number} start={start} />
            <p className="mt-3 text-[14.5px] font-medium">{name}</p>
            <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{note}</p>
          </Panel>
        ))}
        <p className="text-[13px] text-muted-foreground sm:col-span-3">These are real runs on the demo app, not a price list. Your run shows its own tokens and cost. <a className="text-accent-text underline-offset-4 hover:underline" href={LINKS.cost}>Cost guide</a>.</p>
      </div>
    }>
      <p>A real full run on the demo app cost $3.33, with a strong model leading and cheap models testing. A smoke run cost $0.37. Local models cost nothing.</p>
      <p>Your app will differ, so every run shows its tokens and cost, and you can set a budget cap.</p>
    </Section>
  );
}

// ---------- 7. two modes ----------

const SAY = "Tripwire, test https://staging.example.com";
function Typed({ text }: { text: string }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.8 });
  const reduce = useReducedMotion();
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    if (!seen || reduce) return;
    const id = setInterval(() => setN((x) => { if (x >= text.length) { clearInterval(id); return x; } return x + 1; }), 38);
    return () => clearInterval(id);
  }, [seen, reduce, text]);
  const shown = reduce ? text.length : n;
  return <span ref={ref} aria-label={text}><span aria-hidden>{text.slice(0, shown)}</span><span aria-hidden className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] bg-primary" style={{ opacity: shown >= text.length ? 0 : 1 }} /></span>;
}

export function Modes() {
  return (
    <section id="modes" className="scroll-mt-20 border-t border-border/60 py-16 sm:py-24">
      <div className="mx-auto max-w-[1240px] px-4 sm:px-6">
        <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-accent-text">The two modes</p>
        <h2 className="mt-3 text-[30px] font-semibold leading-[1.12] sm:text-[40px]">Two ways to run it</h2>
        <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Panel>
            <p className="font-display text-[20px] font-semibold">Claude Code mode</p>
            <p className="mt-2 text-[15.5px] leading-relaxed text-muted-foreground">Open the repo in Claude Code and ask in plain words. It runs on your own plan. No API keys.</p>
            <div className="mt-4 overflow-x-auto rounded-[12px] border border-border bg-background px-4 py-3 font-mono text-[13px]"><span className="text-muted-foreground">&gt; </span><Typed text={SAY} /></div>
          </Panel>
          <Panel>
            <p className="font-display text-[20px] font-semibold">App mode</p>
            <p className="mt-2 text-[15.5px] leading-relaxed text-muted-foreground">A local dashboard and CLI. Bring your own keys, or run free local models. Watch runs live on the QA Floor, then replay them.</p>
            <motion.ul initial="hidden" whileInView="show" viewport={once} transition={{ staggerChildren: 0.18, delayChildren: 0.3 }} className="mt-4 flex flex-wrap gap-2">
              {["Anthropic", "Google", "OpenAI", "xAI", "Ollama (free, local)"].map((p) => (
                <motion.li key={p} variants={{ hidden: { opacity: 0.25, scale: 0.92 }, show: { opacity: 1, scale: 1 } }} className="rounded-full border border-primary/50 bg-primary/10 px-3 py-1 text-[13px] text-accent-text">{p}</motion.li>
              ))}
            </motion.ul>
          </Panel>
        </div>
      </div>
    </section>
  );
}

// ---------- 8. quick start ----------

const COMMANDS = ["git clone https://github.com/AR-101/tripwire-qa.git", "cd tripwire-qa && npm i -g pnpm@9 && pnpm bootstrap", "pnpm demo"];

export function QuickStart() {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(COMMANDS.join("\n")); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ } };
  return (
    <Section id="start" eyebrow="Quick start" title="Three commands, then one sentence" visual={
      <Panel className="!p-0">
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-[12.5px] text-muted-foreground">
          <span className="size-2.5 rounded-full bg-fail/70" /><span className="size-2.5 rounded-full bg-review/70" /><span className="size-2.5 rounded-full bg-pass/70" />
          <span className="ml-2 font-mono">terminal</span>
          <button type="button" onClick={copy} className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-accent" aria-live="polite">
            {copied ? <><Check className="size-3.5 text-pass" /> Copied</> : <><ClipboardCopy className="size-3.5" /> Copy</>}
          </button>
        </div>
        <motion.ol initial="hidden" whileInView="show" viewport={once} transition={{ staggerChildren: 0.35 }} className="space-y-2 overflow-x-auto p-4 font-mono text-[13px] leading-relaxed">
          {COMMANDS.map((c) => <motion.li key={c} variants={{ hidden: { opacity: 0, x: -10 }, show: { opacity: 1, x: 0 } }} className="whitespace-pre"><span className="text-accent-text">$ </span>{c}</motion.li>)}
          <motion.li variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }} className="!mt-4 border-t border-border pt-4 font-sans text-[12.5px] text-muted-foreground">Then, in Claude Code, in that folder:</motion.li>
          <motion.li variants={{ hidden: { opacity: 0, x: -10 }, show: { opacity: 1, x: 0 } }} className="whitespace-pre"><span className="text-accent-text">&gt; </span>Tripwire, test the demo app</motion.li>
        </motion.ol>
      </Panel>
    }>
      <p>You need Node 22.18 or newer. The third command starts a small booking app with bugs planted on purpose, so there is something to find.</p>
      <p>No Claude Code? Add an API key or a local model and run <span className="font-mono text-[14px] text-foreground">pnpm dashboard</span> for the QA Floor. <a className="text-accent-text underline-offset-4 hover:underline" href={LINKS.appMode}>Set up App mode</a>.</p>
      <p>To test your own app, put its URL on the allowlist first. Only test products you own or have written permission to test.</p>
    </Section>
  );
}

// ---------- 9. closing ----------

export function Closing() {
  const ref = React.useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.6 });
  return (
    <section className="border-t border-border/60 py-20 sm:py-28">
      <div ref={ref} className="mx-auto max-w-[820px] px-4 text-center sm:px-6">
        <TripwireLine height={48} snapKey={seen ? "snap" : undefined} snapAt={0.5} />
        <h2 className="mt-6 text-[32px] font-semibold leading-tight sm:text-[46px]">Point it at something you own</h2>
        <p className="mx-auto mt-4 max-w-[36rem] text-[17px] leading-relaxed text-muted-foreground">Tripwire QA is open source under the MIT license, by AR Designs. Run it on staging. Read the playbooks. Check the evidence yourself. If a bug has no proof, it does not make the report.</p>
        <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <a href={LINKS.repo} className={buttonVariants({ size: "lg" })}><Play className="size-4" /> Get the source (MIT)</a>
          <a href={LINKS.playbooks} className={buttonVariants({ size: "lg", variant: "secondary" })}>Read the playbooks</a>
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-border/60 py-8 text-center text-[13px] text-muted-foreground">
      <p>Tripwire QA. Open source, MIT license. By AR Designs.</p>
      <p className="mt-1">Only test products you own or have written permission to test.</p>
    </footer>
  );
}
