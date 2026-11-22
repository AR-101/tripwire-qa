"use client";
// The QA Floor's agents: small original bots with a dark visor, an antenna status light and
// a uniform in their role's colour. Each sits at a desk whose monitor shows what it is
// doing (its latest screenshot while it tests). Idle loops are CSS classes from globals.css;
// one-shot beats (desk drop, arrival, cheer) use framer-motion. Coordinates are local:
// (0, 0) is the middle of the desk's front edge, the bot sits above it.
import * as React from "react";
import { motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import type { Activity } from "@/lib/run-state";
import { Burst } from "@/components/motion/impact-burst";
import { ACTIVITY, bubbleText, deskName, roleOf } from "./roles";

const VISOR = "#0E1116";
const EYE = "#8BE9FF";
/** Where the status bubble's tail sits, in local units above the desk. */
export const BUBBLE_Y = -74;

function useSvgId(prefix: string) {
  return prefix + React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
}

const delay = (s: number) => ({ animationDelay: `-${s.toFixed(2)}s` });

function Eyes({ activity, phase }: { activity: Activity; phase: number }) {
  const y = -40;
  if (activity === "done") {
    return (
      <g stroke="#7CF0A6" strokeWidth={2} strokeLinecap="round" fill="none">
        <path d={`M -7.6 ${y + 1.3} Q -5 ${y - 2.8} -2.4 ${y + 1.3}`} />
        <path d={`M 2.4 ${y + 1.3} Q 5 ${y - 2.8} 7.6 ${y + 1.3}`} />
      </g>
    );
  }
  if (activity === "failed") {
    return (
      <g stroke="#FF8A8A" strokeWidth={1.8} strokeLinecap="round">
        <path d={`M -7 ${y - 2} l 4 4 M -3 ${y - 2} l -4 4`} />
        <path d={`M 3 ${y - 2} l 4 4 M 7 ${y - 2} l -4 4`} />
      </g>
    );
  }
  if (activity === "blocked") {
    return (
      <g stroke="#FF8A8A" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d={`M -7.6 ${y - 2.3} L -3.4 ${y} L -7.6 ${y + 2.3}`} />
        <path d={`M 7.6 ${y - 2.3} L 3.4 ${y} L 7.6 ${y + 2.3}`} />
      </g>
    );
  }
  const sleepy = activity === "waiting" || activity === "queued" || activity === "idle" || activity === "stopped";
  return (
    <g transform={activity === "thinking" ? "translate(0 -1)" : undefined}>
      <g className={activity === "thinking" ? "tw-look" : undefined} style={delay(phase)}>
        <g className="tw-box tw-blink" style={delay(phase * 1.7)}>
          {sleepy ? (
            <>
              <rect x={-7.2} y={y - 0.6} width={4.4} height={1.9} rx={0.95} fill={EYE} opacity={0.65} />
              <rect x={2.8} y={y - 0.6} width={4.4} height={1.9} rx={0.95} fill={EYE} opacity={0.65} />
            </>
          ) : (
            <>
              <circle cx={-5} cy={y} r={2.3} fill={EYE} />
              <circle cx={5} cy={y} r={2.3} fill={EYE} />
            </>
          )}
        </g>
      </g>
    </g>
  );
}

/** Head with visor, ears and antenna light. Shared by the seated and walking bots. */
export function BotHead({ color, activity, lead, phase = 0 }: { color: string; activity: Activity; lead?: boolean; phase?: number }) {
  const a = ACTIVITY[activity];
  return (
    <g>
      <rect x={-3.5} y={-29} width={7} height={5} fill="var(--desk-top)" />
      <rect x={-16} y={-55} width={32} height={28} rx={10} fill="var(--skin)" stroke="rgba(0,0,0,.1)" />
      <rect x={-18.5} y={-46} width={3.5} height={10} rx={1.75} fill={color} />
      <rect x={15} y={-46} width={3.5} height={10} rx={1.75} fill={color} />
      <rect x={-12} y={-47} width={24} height={14} rx={7} fill={VISOR} />
      <Eyes activity={activity} phase={phase} />
      <path d="M -8.5 -44.6 Q -5.5 -45.9 -1.5 -45.9" stroke="#fff" strokeOpacity={0.28} strokeWidth={1.2} fill="none" strokeLinecap="round" />
      {lead ? (
        <g>
          <path d="M -16.8 -41 Q -17.5 -59.5 0 -59.5 Q 17.5 -59.5 16.8 -41" fill="none" stroke="#3A414D" strokeWidth={2.6} strokeLinecap="round" />
          <rect x={-20.5} y={-46.5} width={6} height={11.5} rx={3} fill="#3A414D" />
          <rect x={14.5} y={-46.5} width={6} height={11.5} rx={3} fill="#3A414D" />
          <path d="M -17.5 -37 Q -14.5 -29.5 -6.5 -30" fill="none" stroke="#3A414D" strokeWidth={1.6} strokeLinecap="round" />
          <circle cx={-6} cy={-30} r={1.9} fill="#FF9F1C" />
        </g>
      ) : null}
      <line x1={0} y1={-55} x2={0} y2={-63} stroke="var(--muted-foreground)" strokeWidth={1.6} strokeLinecap="round" />
      {a.busy ? <circle cx={0} cy={-65.5} r={6} fill={a.color} className="tw-box tw-halo" style={delay(phase)} /> : null}
      <circle cx={0} cy={-65.5} r={3.3} fill={a.color} className={a.busy ? "tw-pulse" : undefined} style={delay(phase)} />
    </g>
  );
}

/** Seated bot: torso, arms on the desk, head. The desk is drawn over its lower half. */
export function SeatedBot({ color, activity, lead, phase = 0 }: { color: string; activity: Activity; lead?: boolean; phase?: number }) {
  const a = ACTIVITY[activity];
  const typing = activity === "testing" || activity === "filing";
  return (
    <g opacity={activity === "stopped" ? 0.7 : 1}>
      <g className={a.busy ? "tw-bob" : undefined} style={delay(phase)}>
        <g className={typing ? "tw-type-l" : undefined} style={delay(phase)}>
          <rect x={-21} y={-16} width={8} height={16} rx={4} fill={color} />
          <rect x={-21} y={-16} width={8} height={16} rx={4} fill="#000" opacity={0.18} />
          <circle cx={-17} cy={-1} r={3.2} fill="var(--skin)" />
        </g>
        <g className={typing ? "tw-type-r" : undefined} style={delay(phase)}>
          <rect x={13} y={-16} width={8} height={16} rx={4} fill={color} />
          <rect x={13} y={-16} width={8} height={16} rx={4} fill="#000" opacity={0.18} />
          <circle cx={17} cy={-1} r={3.2} fill="var(--skin)" />
        </g>
        <rect x={-14.5} y={-25} width={29} height={27} rx={10} fill={color} />
        <rect x={-14.5} y={-10} width={29} height={12} fill="#000" opacity={0.14} />
        <rect x={-4} y={-23.5} width={8} height={3} rx={1.5} fill="#fff" opacity={0.45} />
        <circle cx={7.5} cy={-15} r={2} fill="#fff" opacity={0.75} />
        <BotHead color={color} activity={activity} lead={lead} phase={phase} />
      </g>
    </g>
  );
}

/** Standing bot for walk-ins: legs step, arms swing. (0, 0) is the hips. */
export function WalkingBot({ color, lead }: { color: string; lead?: boolean }) {
  return (
    <g>
      <ellipse cx={0} cy={21} rx={13} ry={3.6} fill="var(--shadow)" />
      <g className="tw-step-a"><rect x={-10} y={0} width={8} height={19} rx={4} fill={color} /><rect x={-10} y={0} width={8} height={19} rx={4} fill="#000" opacity={0.3} /></g>
      <g className="tw-step-b"><rect x={2} y={0} width={8} height={19} rx={4} fill={color} /><rect x={2} y={0} width={8} height={19} rx={4} fill="#000" opacity={0.3} /></g>
      <g className="tw-step-b"><rect x={-21} y={-21} width={8} height={17} rx={4} fill={color} /><rect x={-21} y={-21} width={8} height={17} rx={4} fill="#000" opacity={0.18} /></g>
      <g className="tw-step-a"><rect x={13} y={-21} width={8} height={17} rx={4} fill={color} /><rect x={13} y={-21} width={8} height={17} rx={4} fill="#000" opacity={0.18} /></g>
      <rect x={-14.5} y={-27} width={29} height={29} rx={10} fill={color} />
      <rect x={-4} y={-25.5} width={8} height={3} rx={1.5} fill="#fff" opacity={0.45} />
      <g transform="translate(0 -2)"><BotHead color={color} activity="thinking" lead={lead} /></g>
    </g>
  );
}

function Desk({ wide }: { wide?: boolean }) {
  const w = wide ? 84 : 70;
  return (
    <g>
      <rect x={-w / 2} y={-3} width={w} height={8} rx={3} fill="var(--desk-top)" />
      <rect x={-w / 2 + 3} y={5} width={w - 6} height={22} rx={3} fill="var(--desk)" />
      <rect x={-w / 2 + 9} y={11} width={18} height={2.2} rx={1.1} fill="var(--desk-top)" opacity={0.6} />
      {wide ? (
        <g>
          <rect x={-35} y={-11} width={8} height={8.5} rx={1.6} fill="#F4F1EA" />
          <path d="M -27 -9 q 4 0 4 2.6 q 0 2.6 -4 2.6" fill="none" stroke="#F4F1EA" strokeWidth={1.5} />
          <rect x={-34} y={-10} width={6} height={1.6} fill="#8B5A2B" opacity={0.85} />
        </g>
      ) : null}
    </g>
  );
}

function ScreenContent({ activity, shot, clip }: { activity: Activity; shot?: string; clip: string }) {
  const X = 8.5, Y = -31.5, Wd = 25, Ht = 17;
  switch (activity) {
    case "testing":
      return shot ? (
        <g clipPath={`url(#${clip})`}>
          <image href={shot} x={X} y={Y} width={Wd} height={Ht} preserveAspectRatio="xMidYMin slice" />
          <rect className="tw-scan" x={X} y={Y - 1} width={Wd} height={1.4} fill="var(--signal)" opacity={0.75} />
        </g>
      ) : (
        <g clipPath={`url(#${clip})`}>
          <rect x={X} y={Y} width={Wd} height={3.6} fill="#1F2733" />
          <circle cx={X + 2.2} cy={Y + 1.8} r={0.9} fill="#FF5F57" />
          <circle cx={X + 4.8} cy={Y + 1.8} r={0.9} fill="#FEBC2E" />
          <g className="tw-scroll">
            {[[5.5, 15], [8.5, 19], [11.5, 10], [14.5, 17], [17.5, 12], [20.5, 15], [23.5, 9]].map(([dy, w], i) => (
              <rect key={i} x={X + 2.5} y={Y + dy} width={w} height={1.6} rx={0.8} fill={i === 2 ? "var(--signal)" : "#3B4657"} />
            ))}
          </g>
        </g>
      );
    case "thinking":
      return (
        <g>
          {[15, 21, 27].map((cx, i) => <circle key={cx} cx={cx} cy={-23} r={1.8} fill="var(--violet)" className="tw-dot" style={{ animationDelay: `${i * 0.18}s` }} />)}
        </g>
      );
    case "filing":
      return (
        <g>
          <rect x={15} y={-29.5} width={12} height={13.5} rx={1.6} fill="#F4F1EA" opacity={0.92} />
          {[-26.5, -23.5, -20.5].map((y, i) => <rect key={y} x={17} y={y} width={i === 2 ? 5 : 8} height={1.5} rx={0.75} fill="var(--primary)" className="tw-dot" style={{ animationDelay: `${i * 0.2}s` }} />)}
        </g>
      );
    case "reviewing":
      return (
        <g stroke="var(--amber-200)" strokeWidth={1.8} fill="none" strokeLinecap="round">
          <circle cx={19.5} cy={-24.5} r={4.4} />
          <path d="M 22.7 -21.3 L 26.5 -17.5" />
        </g>
      );
    case "blocked":
      return (
        <g className="tw-pulse">
          <path d="M 21 -29 L 27.5 -16.8 L 14.5 -16.8 Z" fill="var(--fail)" />
          <rect x={20.3} y={-26} width={1.4} height={5} rx={0.7} fill={VISOR} />
          <circle cx={21} cy={-19} r={0.9} fill={VISOR} />
        </g>
      );
    case "done":
      return <path d="M 15.5 -23 L 19.5 -19 L 27 -27" fill="none" stroke="var(--pass)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />;
    case "failed":
      return <path d="M 16.5 -27.5 L 25.5 -18.5 M 25.5 -27.5 L 16.5 -18.5" fill="none" stroke="var(--fail)" strokeWidth={2.2} strokeLinecap="round" />;
    case "waiting":
      return <path d="M 17.5 -28.5 h 7 l -3.5 5.5 l 3.5 5.5 h -7 l 3.5 -5.5 z" fill="none" stroke="var(--not-run)" strokeWidth={1.4} strokeLinejoin="round" />;
    default:
      return <circle cx={21} cy={-23} r={1.2} fill="var(--not-run)" opacity={0.6} />;
  }
}

function Monitor({ activity, shot }: { activity: Activity; shot?: string }) {
  const clip = useSvgId("scr");
  return (
    <g>
      <rect x={18.5} y={-12.5} width={5} height={10} fill="var(--desk)" />
      <rect x={13} y={-4.5} width={16} height={2.5} rx={1.25} fill="var(--desk)" />
      <rect x={6} y={-34} width={30} height={22} rx={3.5} fill="var(--desk-top)" stroke="var(--border)" />
      <clipPath id={clip}><rect x={8.5} y={-31.5} width={25} height={17} rx={2} /></clipPath>
      <rect x={8.5} y={-31.5} width={25} height={17} rx={2} fill={VISOR} />
      <ScreenContent activity={activity} shot={shot} clip={clip} />
    </g>
  );
}

function Bubble({ text, color, y }: { text: string; color: string; y: number }) {
  const w = Math.max(46, text.length * 6.7 + 30);
  return (
    <motion.g key={text} initial={{ scale: 0.55, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 640, damping: 20 }}
      style={{ transformBox: "fill-box", transformOrigin: "50% 100%" }} pointerEvents="none">
      <rect x={-w / 2} y={y - 21} width={w} height={21} rx={10.5} fill="var(--popover)" stroke="var(--border)" />
      <path d={`M -4.5 ${y - 0.5} L 0 ${y + 4.5} L 4.5 ${y - 0.5}`} fill="var(--popover)" stroke="var(--border)" strokeLinejoin="round" />
      <line x1={-3.7} x2={3.7} y1={y - 0.5} y2={y - 0.5} stroke="var(--popover)" strokeWidth={1.8} />
      <circle cx={-w / 2 + 11.5} cy={y - 10.5} r={3.2} fill={color} />
      <text x={-w / 2 + 20} y={y - 6.3} fill="var(--foreground)" style={{ font: "500 12.5px var(--font-sans)" }}>{text}</text>
    </motion.g>
  );
}

export interface StationProps {
  id: string;
  type: string;
  activity: Activity;
  /** Name plate, e.g. "Payments 2". Defaults from id and type. */
  label?: string;
  /** Bubble text; defaults to the activity label. */
  bubble?: string;
  /** Latest screenshot URL, shown on the monitor while testing. */
  shot?: string;
  scale?: number;
  /** Seconds to offset the idle loops so neighbours do not move in lockstep. */
  phase?: number;
  /** Wall-clock ms when the agent arrived: plays the desk drop and keeps the chair empty for `arriveIn` s (it is walking in). */
  enterAt?: number;
  arriveIn?: number;
  /** Wall-clock ms when it finished: plays a little cheer. */
  cheerAt?: number;
  selected?: boolean;
  title?: string;
  onSelect?: (id: string) => void;
}

/** Desk, bot, monitor, bubble and name plate. Memoised: pass primitives only. */
export const Workstation = React.memo(function Workstation(p: StationProps) {
  const reduce = useReducedMotion();
  const role = roleOf(p.type);
  const lead = p.type === "lead";
  const s = p.scale ?? 1;
  const a = ACTIVITY[p.activity];
  const phase = p.phase ?? 0;
  const [enter] = React.useState(() => {
    if (reduce || p.enterAt === undefined) return null;
    const since = (Date.now() - p.enterAt) / 1000;
    if (since > 1.6) return null;
    return { desk: Math.max(0, 0.55 - since), bot: Math.max(0, (p.arriveIn ?? 0.9) - since) };
  });
  const cheer = !reduce && p.cheerAt !== undefined && Date.now() - p.cheerAt < 1400;
  const showBubble = a.busy || p.activity === "waiting" || p.activity === "queued" || p.activity === "failed";
  const label = p.label ?? deskName(p.id, p.type);
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); p.onSelect?.(p.id); } };
  return (
    <g role={p.onSelect ? "button" : undefined} tabIndex={p.onSelect ? 0 : undefined} aria-label={`${label}: ${a.label}`} onClick={p.onSelect ? () => p.onSelect?.(p.id) : undefined} onKeyDown={p.onSelect ? onKey : undefined}
      style={{ cursor: p.onSelect ? "pointer" : undefined, outline: "none" }} className="group/desk">
      {p.title ? <title>{p.title}</title> : null}
      <rect x={-50 * s} y={(BUBBLE_Y - 6) * s - 21} width={100 * s} height={(36 - BUBBLE_Y + 6) * s + 21 + 6} rx={14}
        fill={p.selected ? "color-mix(in oklab, var(--primary) 8%, transparent)" : "transparent"}
        stroke={p.selected ? "var(--primary)" : "transparent"} strokeDasharray="5 5" className={p.selected ? "tw-march" : "transition-[stroke] group-hover/desk:stroke-[var(--input)] group-focus-visible/desk:stroke-[var(--ring)]"} />
      <motion.g initial={enter ? { y: -34, opacity: 0, scale: 0.7 } : false} animate={{ y: 0, opacity: 1, scale: 1 }}
        transition={{ type: "spring", stiffness: 430, damping: 17, delay: enter?.desk ?? 0 }}>
        <g transform={`scale(${s})`}>
          <ellipse cx={0} cy={29} rx={lead ? 46 : 38} ry={4} fill="var(--shadow)" />
          <rect x={-18} y={-46} width={36} height={42} rx={10} fill="var(--desk)" />
          <motion.g initial={enter ? { opacity: 0, scaleY: 0.8 } : false} animate={{ opacity: 1, scaleY: 1 }}
            transition={{ opacity: { duration: 0.01, delay: enter?.bot ?? 0 }, scaleY: { type: "spring", stiffness: 700, damping: 12, delay: enter?.bot ?? 0 } }}
            style={{ transformBox: "fill-box", transformOrigin: "50% 100%" }}>
            <motion.g key={cheer ? `c${p.cheerAt}` : "still"} initial={cheer ? { y: 0 } : false} animate={cheer ? { y: [0, -11, 0, -4, 0] } : { y: 0 }} transition={{ duration: 0.75, ease: "easeOut" }}>
              <SeatedBot color={role.color} activity={p.activity} lead={lead} phase={phase} />
            </motion.g>
          </motion.g>
          <Desk wide={lead} />
          <Monitor activity={p.activity} shot={p.shot} />
        </g>
      </motion.g>
      {showBubble && !(enter && enter.bot > 0.3) ? <Bubble text={p.bubble ?? bubbleText(p.activity)} color={a.color} y={BUBBLE_Y * s} /> : null}
      {p.activity === "done" || p.activity === "failed" ? (
        <g transform={`translate(${15 * s} ${-55 * s})`} pointerEvents="none">
          <circle r={6.5} fill={p.activity === "done" ? "var(--pass)" : "var(--fail)"} stroke="var(--floor-tile)" strokeWidth={2} />
          {p.activity === "done"
            ? <path d="M -3 0 L -0.8 2.3 L 3.2 -2.4" fill="none" stroke="#fff" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
            : <path d="M -2.4 -2.4 L 2.4 2.4 M 2.4 -2.4 L -2.4 2.4" fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" />}
        </g>
      ) : null}
      {cheer ? <Burst key={p.cheerAt} x={0} y={-70 * s} size={22} rays={9} color="var(--pass)" /> : null}
      <motion.text x={0} y={30 * s + 15} textAnchor="middle" fill="var(--muted-foreground)" style={{ font: "600 12.5px var(--font-sans)" }}
        initial={enter ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.25, delay: (enter?.desk ?? 0) + 0.12 }}>{label}</motion.text>
    </g>
  );
});

const DEMO: { type: string; id: string; activity: Activity; bubble?: string }[] = [
  { type: "lead", id: "lead", activity: "thinking", bubble: "planning" },
  { type: "recon", id: "recon-1", activity: "testing", bubble: "crawling" },
  { type: "payments", id: "payments-1", activity: "filing" },
  { type: "reviewer", id: "reviewer-1", activity: "reviewing" },
  { type: "functional", id: "functional-2", activity: "blocked" },
  { type: "end-to-end", id: "end-to-end-1", activity: "done" },
  { type: "smoke", id: "smoke-1", activity: "failed" },
  { type: "usability-accessibility", id: "usability-accessibility-1", activity: "waiting" },
  { type: "exploratory", id: "exploratory-1", activity: "queued" },
];

/** Kit page: every role colour and every state, plus a replayable arrival. */
export function AgentFigureDemo() {
  const [run, setRun] = React.useState<{ key: number; at?: number }>({ key: 0 });
  return (
    <div className="space-y-3">
      <svg viewBox="0 0 1000 176" className="w-full overflow-visible" role="img" aria-label="Agent figures in each state">
        {DEMO.map((d, i) => (
          <g key={`${d.id}-${run.key}`} transform={`translate(${56 + i * 111} 112)`}>
            <Workstation id={d.id} type={d.type} activity={d.activity} bubble={d.bubble} scale={0.9} phase={i * 0.37}
              enterAt={run.at === undefined ? undefined : run.at + i * 90} arriveIn={0.75} />
          </g>
        ))}
      </svg>
      <button type="button" className="text-[13px] font-medium text-accent-text hover:underline" onClick={() => setRun((r) => ({ key: r.key + 1, at: Date.now() }))}>
        Replay the arrival
      </button>
    </div>
  );
}
