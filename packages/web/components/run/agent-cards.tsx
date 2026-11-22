"use client";
// The Live run team view: one card per agent. A wave in the agent's colour rises as it
// works through its steps and floods the card when it finishes; a chip pops up with what
// it is doing right now. Around the cards: the team ring, the stage tracker and the
// colour stat tiles. Everything reads the same RunModel as the office floor.
import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Accessibility, Bot, Braces, Brain, Bug, Camera, Check, ClipboardList, Compass, CreditCard, Crown, FileText, Flame, Gauge, GitCompareArrows,
  Globe, Hourglass, Keyboard, ListChecks, MonitorSmartphone, MousePointerClick, OctagonX, Pin, Repeat2, Route, Scale, Send, ShieldCheck, Swords,
  TextCursorInput, TriangleAlert, User, Zap,
} from "lucide-react";
import type { Activity, AgentView, RunModel } from "@/lib/run-state";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/lib/reduced-motion";
import { CountUp } from "@/components/motion/count-up";
import { ACTIVITY, bubbleText, deskName, roleOf, vividOf } from "@/components/floor/roles";

type Icon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

const ROLE_ICON: Record<string, Icon> = {
  lead: Crown, recon: Compass, "change-impact": GitCompareArrows, functional: ListChecks, "end-to-end": Route, exploratory: Zap,
  "cross-browser": MonitorSmartphone, payments: CreditCard, forms: TextCursorInput, api: Braces, smoke: Flame, performance: Gauge,
  "security-hygiene": ShieldCheck, "usability-accessibility": Accessibility, regression: Repeat2, reviewer: Scale, skeptic: Swords,
  "crowd-user": User, report: FileText,
};
const ACTIVITY_ICON: Record<Activity, Icon> = {
  queued: Hourglass, thinking: Brain, testing: MousePointerClick, waiting: Hourglass, filing: Pin, reviewing: Scale, blocked: TriangleAlert,
  done: Check, failed: OctagonX, stopped: OctagonX, idle: Hourglass,
};
const VERB_ICON: [RegExp, Icon][] = [[/snap/, Camera], [/typing/, Keyboard], [/brows|crawl/, Globe], [/API/, Braces], [/assign|messag/, Send], [/planning|coverage/, ClipboardList]];

const EASE = "cubic-bezier(.16,1,.3,1)";
const WAVE = "M0 6 Q15 0 30 6 T60 6 T90 6 T120 6 T150 6 T180 6 T210 6 T240 6 V12 H0 Z";

/** How full the card is, 0 to 1. With a step budget it is steps used; without one it creeps
 *  up and never quite fills until the agent says it is done. */
export function progressOf(a: AgentView) {
  if (a.activity === "done") return 1;
  const raw = a.stepBudget ? a.steps / a.stepBudget : 1 - Math.exp(-a.steps / 22);
  return Math.max(a.steps ? 0.1 : 0.04, Math.min(0.93, raw));
}

function Liquid({ pct, color, busy }: { pct: number; color: string; busy: boolean }) {
  const paused = busy ? undefined : "paused";
  return (
    <div aria-hidden className="absolute inset-x-0 bottom-0" style={{ height: `${pct * 100}%`, transition: `height 1.2s ${EASE}` }}>
      {pct < 1 ? (
        <>
          <svg className="tw-wave-slow absolute -top-[10px] left-0 h-[11px] w-[200%] opacity-45" viewBox="0 0 240 12" preserveAspectRatio="none" style={{ animationPlayState: paused }}><path d={WAVE} fill={color} /></svg>
          <svg className="tw-wave absolute -top-[8px] left-0 h-[11px] w-[200%]" viewBox="0 0 240 12" preserveAspectRatio="none" style={{ animationPlayState: paused }}><path d={WAVE} fill={color} /></svg>
        </>
      ) : null}
      <div className="absolute inset-0" style={{ background: color, transition: "background-color .6s" }} />
      {busy && pct < 1 ? (
        <div className="absolute inset-0 overflow-hidden">
          {[18, 46, 71, 88].map((left, i) => (
            <span key={left} className="tw-bubble absolute bottom-0 rounded-full bg-white/45" style={{ left: `${left}%`, width: 5 + (i % 3) * 2, height: 5 + (i % 3) * 2, animationDelay: `${i * 0.62}s` }} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function doingLine(a: AgentView) {
  if (a.activity === "done") return a.summary ?? "Finished its checks.";
  if (a.activity === "failed") return a.error ?? "Stopped with an error.";
  if (a.activity === "stopped") return "Stopped before it finished.";
  if (a.activity === "queued") return "Waiting for a free seat.";
  return a.lastText ?? (a.lastTool ? `Last tool: ${a.lastTool}` : a.scope[0] ?? "Getting ready.");
}

/** The card's text, drawn twice: once in the theme's ink and once (ink = true) in dark ink,
 *  clipped to the liquid so words stay readable as the colour rises over them. */
function CardBody({ a, ink, color, pct }: { a: AgentView; ink?: boolean; color: string; pct: number }) {
  const RoleIcon = ROLE_ICON[a.type] ?? Bot;
  const role = roleOf(a.type);
  return (
    <div className={cn("absolute inset-0 flex flex-col p-3.5", ink ? "text-ink" : "text-foreground")}>
      <div className={cn("flex items-center gap-2.5", a.activity === "done" ? "pr-9" : "pr-[92px]")}>
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-[13px]", ink ? "bg-ink" : "bg-secondary")} style={ink ? { color } : undefined}>
          <RoleIcon className="size-[19px]" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-display text-[15.5px] font-semibold leading-tight">{deskName(a.id, a.type)}</span>
          <span className={cn("block truncate text-[12px]", ink ? "text-ink/70" : "text-muted-foreground")}>{role.label}{a.tier ? ` · ${a.tier}` : ""}</span>
        </span>
      </div>
      <p className={cn("mt-auto line-clamp-1 text-[12.5px] leading-snug", ink ? "text-ink/85" : "text-muted-foreground")}>{doingLine(a)}</p>
      <div className={cn("mt-1 flex items-center justify-between gap-2 text-[12px] font-medium", ink ? "text-ink/80" : "text-muted-foreground")}>
        <span className="truncate">{a.steps} step{a.steps === 1 ? "" : "s"}{a.findings ? ` · ${a.findings} found` : ""}</span>
        <span className="font-display text-[15px] font-semibold tabular">{Math.round(pct * 100)}%</span>
      </div>
    </div>
  );
}

function ActivityPop({ a }: { a: AgentView }) {
  const reduce = useReducedMotion();
  const act = ACTIVITY[a.activity];
  const text = bubbleText(a.activity, a.pending);
  const Icon = VERB_ICON.find(([re]) => re.test(text))?.[1] ?? ACTIVITY_ICON[a.activity];
  const done = a.activity === "done";
  const bad = a.activity === "failed" || a.activity === "blocked";
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={done ? "done" : text}
        initial={reduce ? { opacity: 0 } : { scale: 0, y: 14, rotate: -14, opacity: 0 }}
        animate={{ scale: 1, y: 0, rotate: 0, opacity: 1 }}
        exit={reduce ? { opacity: 0 } : { scale: 0.4, y: -14, opacity: 0 }}
        transition={{ type: "spring", stiffness: 520, damping: 15, mass: 0.7 }}
        className={cn("absolute right-3 top-3 z-30 inline-flex h-7 items-center gap-1.5 rounded-full text-[11.5px] font-semibold shadow-[0_6px_16px_-6px_rgba(0,0,0,.55)]",
          done ? "w-7 justify-center bg-ink text-white" : bad ? "bg-fail px-2.5 text-white" : act.busy ? "bg-pill px-2.5 text-pill-foreground" : "border border-border bg-card px-2.5 text-muted-foreground")}>
        <Icon className={cn("size-3.5 shrink-0", act.busy && !bad && "tw-wiggle")} strokeWidth={done ? 3.2 : 2.2} />
        {done ? <span className="sr-only">done</span> : text}
      </motion.span>
    </AnimatePresence>
  );
}

export function AgentCard({ a, selected, onSelect, index }: { a: AgentView; selected?: boolean; onSelect?: (id: string) => void; index: number }) {
  const reduce = useReducedMotion();
  const act = ACTIVITY[a.activity];
  const pct = progressOf(a);
  const dead = a.activity === "failed" || a.activity === "stopped";
  const color = dead ? "var(--sev-low)" : vividOf(a.type);
  // "+1" floats up each time this agent files something.
  const [plus, setPlus] = React.useState(0);
  const seen = React.useRef(a.findings);
  React.useEffect(() => {
    if (a.findings > seen.current) setPlus((n) => n + 1);
    seen.current = a.findings;
  }, [a.findings]);
  return (
    <motion.button type="button" layout onClick={() => onSelect?.(a.id)}
      aria-label={`${deskName(a.id, a.type)}, ${roleOf(a.type).label}: ${act.label}, ${Math.round(pct * 100)} percent`}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 40, scale: 0.7, rotate: index % 2 ? 5 : -5 }}
      animate={a.activity === "blocked" && !reduce ? { opacity: 1, y: 0, scale: 1, rotate: [0, -1.5, 1.5, -1, 0] } : { opacity: 1, y: 0, scale: 1, rotate: 0 }}
      exit={{ opacity: 0, scale: 0.8 }}
      whileHover={reduce ? undefined : { y: -6, scale: 1.02 }} whileTap={reduce ? undefined : { scale: 0.96 }}
      transition={{ type: "spring", stiffness: 300, damping: 19, mass: 0.9 }}
      className={cn("relative h-[132px] overflow-hidden rounded-[20px] border bg-card text-left outline-offset-2",
        selected ? "border-foreground ring-2 ring-foreground/60" : act.busy ? "border-input" : "border-border")}>
      <Liquid pct={pct} color={color} busy={act.busy} />
      <CardBody a={a} color={color} pct={pct} />
      <div aria-hidden className="pointer-events-none absolute inset-0 z-20" style={{ clipPath: `inset(${(1 - pct) * 100}% 0 0 0)`, transition: `clip-path 1.2s ${EASE}` }}>
        <CardBody a={a} ink color={color} pct={pct} />
      </div>
      <ActivityPop a={a} />
      <AnimatePresence>
        {plus ? (
          <motion.span key={plus} aria-hidden initial={{ opacity: 0, y: 10, scale: 0.5 }} animate={{ opacity: [0, 1, 1, 0], y: -34, scale: [0.5, 1.25, 1, 1] }} transition={{ duration: 1.5, times: [0, 0.2, 0.7, 1] }}
            className="absolute right-4 top-12 z-30 inline-flex items-center gap-1 rounded-full bg-fail px-2 py-0.5 text-[12px] font-bold text-white">
            <Bug className="size-3" /> +1
          </motion.span>
        ) : null}
      </AnimatePresence>
    </motion.button>
  );
}

export function AgentCards({ team, selected, onSelect, live }: { team: AgentView[]; selected?: string; onSelect?: (id: string) => void; live?: boolean }) {
  if (!team.length) {
    return (
      <div className="grid h-[240px] place-items-center rounded-[22px] border border-dashed border-input bg-card/40 text-center">
        <div>
          <div className="tw-float mx-auto grid size-14 place-items-center rounded-[18px] bg-v-yellow text-ink"><Crown className="size-6" /></div>
          <p className="mt-3 font-display text-[17px] font-semibold">{live ? "The Lead is on the way" : "No agents in this run"}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{live ? "Cards drop in here as the Lead hires each tester." : "It ended before anyone was assigned."}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
      <AnimatePresence mode="popLayout" initial={false}>
        {team.map((a, i) => <AgentCard key={a.id} a={a} index={i} selected={selected === a.id} onSelect={onSelect} />)}
      </AnimatePresence>
    </div>
  );
}

// ---------- team ring ----------

/** One segment per tester: coloured when done, pulsing while busy, grey while waiting. */
export function TeamRing({ team, size = 172 }: { team: AgentView[]; size?: number }) {
  const reduce = useReducedMotion();
  const testers = team.filter((a) => a.id !== "lead");
  const n = testers.length;
  const done = testers.filter((a) => a.activity === "done").length;
  const stroke = 14;
  const r = (size - stroke) / 2 - 2;
  const C = 2 * Math.PI * r;
  const round = n <= 16;
  const gap = n > 1 ? (round ? stroke + 5 : 3) : 0;
  const seg = n ? Math.max(1, C / n - gap) : C;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={n ? `${done} of ${n} agents done` : "No agents yet"}>
      <svg viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90">
        {n === 0 ? (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--input)" strokeWidth={stroke} strokeDasharray="10 14" strokeLinecap="round" className="tw-dash" />
        ) : testers.map((a, i) => {
          const act = ACTIVITY[a.activity];
          const dead = a.activity === "failed" || a.activity === "stopped";
          const colour = a.activity === "done" ? vividOf(a.type) : dead ? "var(--fail)" : act.busy ? vividOf(a.type) : "var(--input)";
          return (
            <motion.circle key={a.id} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap={round ? "round" : "butt"}
              stroke={colour} strokeDasharray={`${seg} ${C - seg}`} strokeDashoffset={-(i * (seg + gap))}
              initial={reduce ? false : { opacity: 0, strokeWidth: 0 }} animate={{ opacity: act.busy ? 0.55 : 1, strokeWidth: a.activity === "done" ? stroke : stroke - 3 }}
              transition={{ type: "spring", stiffness: 260, damping: 14 }}
              className={act.busy ? "tw-pulse" : undefined} style={{ transition: "stroke .6s" }} />
          );
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="font-display text-[40px] font-semibold leading-none"><CountUp value={done} /><span className="text-[20px] text-muted-foreground">/{n}</span></div>
          <div className="mt-1 text-[12px] font-medium text-muted-foreground">{n ? "agents done" : "planning"}</div>
        </div>
      </div>
    </div>
  );
}

// ---------- stage tracker ----------

const STAGES: { label: string; icon: Icon; hint: string }[] = [
  { label: "Plan", icon: ClipboardList, hint: "The Lead reads the brief and writes the test plan." },
  { label: "Map", icon: Compass, hint: "Recon walks the site and draws the map." },
  { label: "Test", icon: MousePointerClick, hint: "Testers click, type and try to break things." },
  { label: "Review", icon: Scale, hint: "Reviewers repeat each bug before it counts." },
  { label: "Report", icon: FileText, hint: "The Reporter writes it up with the proof." },
];
const isRecon = (t: string) => t === "recon" || t === "change-impact";
const isReview = (t: string) => t === "reviewer" || t === "skeptic";

/** Which stage the run is in: 0 to 4, or 5 once it has ended. */
export function stageOf(model: RunModel, ended: boolean) {
  if (ended) return 5;
  const team = model.team.filter((a) => a.id !== "lead");
  const busy = (pred: (t: string) => boolean) => team.some((a) => pred(a.type) && ACTIVITY[a.activity].busy);
  const testers = team.filter((a) => !isRecon(a.type) && !isReview(a.type) && a.type !== "report");
  if (model.compiled || team.some((a) => a.type === "report")) return 4;
  if (busy(isReview) && !testers.some((a) => ACTIVITY[a.activity].busy)) return 3;
  if (testers.length) return 2;
  if (team.some((a) => isRecon(a.type))) return 1;
  return 0;
}

export function stageLine(model: RunModel, stage: number, verdict?: string) {
  const team = model.team.filter((a) => a.id !== "lead");
  const busy = team.filter((a) => ACTIVITY[a.activity].busy).length;
  if (stage >= 5) return verdict ? `All done. The verdict: ${verdict}.` : "The run has ended.";
  if (stage === 4) return "The Reporter is writing it all up.";
  if (stage === 3) return "Reviewers are double-checking every bug.";
  if (stage === 2) return busy ? `${busy} agent${busy === 1 ? " is" : "s are"} poking at your site right now.` : "Testers are lining up.";
  if (stage === 1) return "Recon is walking the site and drawing the map.";
  return "The Lead is reading the brief and planning the attack.";
}

export function StageTrack({ stage }: { stage: number }) {
  const reduce = useReducedMotion();
  return (
    <ol className="flex items-center gap-1.5" aria-label="Stages of the run">
      {STAGES.map((s, i) => {
        const done = i < stage;
        const on = i === stage;
        return (
          <React.Fragment key={s.label}>
            <li className="flex min-w-0 flex-col items-center gap-1.5" title={s.hint} aria-current={on ? "step" : undefined}>
              <motion.span animate={on && !reduce ? { y: [0, -5, 0], scale: [1, 1.08, 1] } : { y: 0, scale: 1 }} transition={on ? { duration: 1.1, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
                className={cn("grid size-10 place-items-center rounded-[14px] transition-colors duration-500", on ? "bg-v-yellow text-ink shadow-[0_8px_22px_-8px_var(--v-yellow)]" : done ? "bg-v-mint text-ink" : "bg-secondary text-muted-foreground")}>
                {done ? <Check className="size-[18px]" strokeWidth={3} /> : <s.icon className="size-[18px]" />}
              </motion.span>
              <span className={cn("text-[11.5px] font-semibold", on ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
            </li>
            {i < STAGES.length - 1 ? (
              <li aria-hidden className="relative mb-5 h-[3px] min-w-3 flex-1 overflow-hidden rounded-full" style={{ backgroundImage: "repeating-linear-gradient(90deg, var(--input) 0 8px, transparent 8px 13px)" }}>
                <motion.span className="absolute inset-y-0 left-0" style={{ backgroundImage: "repeating-linear-gradient(90deg, var(--v-mint) 0 8px, transparent 8px 13px)" }}
                  initial={false} animate={{ width: done ? "100%" : on ? "45%" : "0%" }} transition={reduce ? { duration: 0 } : { duration: 0.9, ease: [0.16, 1, 0.3, 1] }} />
              </li>
            ) : null}
          </React.Fragment>
        );
      })}
    </ol>
  );
}

// ---------- colour stat tile ----------

/** A solid vivid tile with one big figure. `bump` (any value) makes the figure hop when it changes. */
export function ColorTile({ color, label, icon, children, sub, bump, className, small }: {
  color: "yellow" | "violet" | "orange" | "pink" | "lime" | "mint" | "blue"; label: string; icon: React.ReactNode; children: React.ReactNode; sub?: React.ReactNode; bump?: string | number; className?: string; small?: boolean;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div whileHover={reduce ? undefined : { y: -5, rotate: -1.2 }} transition={{ type: "spring", stiffness: 320, damping: 16 }}
      className={cn("relative overflow-hidden rounded-[22px] p-4 text-ink", className)} style={{ background: `var(--v-${color})` }}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink/75">{label}</span>
        <span className="grid size-9 place-items-center rounded-[12px] bg-ink [&_svg]:size-[17px]" style={{ color: `var(--v-${color})` }}>{icon}</span>
      </div>
      <motion.div key={bump} initial={bump === undefined || reduce ? false : { scale: 1.35, y: -6 }} animate={{ scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 12 }}
        className={cn("mt-3 origin-left font-display font-semibold leading-none tracking-tight", small ? "text-[24px]" : "text-[34px]")}>{children}</motion.div>
      {sub ? <div className="mt-1.5 truncate text-[12.5px] font-medium text-ink/70">{sub}</div> : null}
    </motion.div>
  );
}
