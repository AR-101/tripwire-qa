"use client";
// The QA Floor, the Live Run's main view: one canvas with the Command room (the Lead),
// Recon, the Testing bay, the Findings board and the Review desk, plus a corridor with the
// tripwire stretched across it. Every animated beat is derived from the run model and the
// wall-clock stamps it records, so live streams and replays render the same way and a
// remount never replays stale animations.
import * as React from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import type { AgentView, Moment, RunModel } from "@/lib/run-state";
import type { MergedFinding } from "@/lib/types";
import { fileUrl, money } from "@/lib/utils";
import { Burst } from "@/components/motion/impact-burst";
import { SEV_COLOR, StampSVG } from "@/components/motion/stamps";
import { TripwireWire } from "@/components/motion/tripwire-line";
import { BUBBLE_Y, WalkingBot, Workstation } from "./agent-figure";
import { ACTIVITY, bubbleText, deskName, roleOf } from "./roles";

export const FLOOR_W = 1120;
export const FLOOR_H = 600;

type Rect = { x: number; y: number; w: number; h: number };
const R = {
  command: { x: 20, y: 20, w: 270, h: 210 },
  recon: { x: 20, y: 246, w: 270, h: 196 },
  bay: { x: 306, y: 20, w: 480, h: 422 },
  wall: { x: 802, y: 20, w: 298, h: 246 },
  review: { x: 802, y: 282, w: 298, h: 160 },
  corridor: { x: 20, y: 458, w: 1080, h: 122 },
} satisfies Record<string, Rect>;
const WIRE = { x1: 46, x2: 1074, y: 506 };
const LANE = 552;
const DOOR_X = -18;

type Pos = { x: number; y: number; s: number };
type DeskRoom = "recon" | "bay" | "review";
const LEAD: Pos = { x: 98, y: 160, s: 1 };
const FINISHED = new Set(["done", "failed", "stopped"]);

// ---------- geometry ----------

function bayGrid(n: number) {
  const [cols, rows] = n <= 12 ? [4, 3] : n <= 15 ? [5, 3] : n <= 18 ? [6, 3] : [6, 4];
  const s = cols === 4 ? 0.88 : cols === 5 ? 0.8 : rows === 3 ? 0.72 : 0.58;
  const top = R.bay.y + 30;
  const bottom = R.bay.y + R.bay.h - 4;
  const up = -BUBBLE_Y * s + 21;
  const down = 30 * s + 19;
  return { cols, rows, s, y0: top + up, dy: (bottom - top - up - down) / (rows - 1) };
}

/** Desks are handed out once and kept, so nobody jumps around mid-run. A full room reuses
 *  the desk of whoever finished first; if nobody has, the newcomer waits in the overflow. */
class FloorLayout {
  private slots = new Map<string, { room: DeskRoom; index: number }>();
  private occ: Record<DeskRoom, (string | undefined)[]> = { recon: [], bay: [], review: [] };
  overflow: Record<DeskRoom, number> = { recon: 0, bay: 0, review: 0 };
  private bayHigh = 0;

  update(team: AgentView[]) {
    this.overflow = { recon: 0, bay: 0, review: 0 };
    const byId = new Map(team.map((a) => [a.id, a]));
    for (const a of team) {
      if (a.id === "lead" || this.slots.has(a.id)) continue;
      const home = roleOf(a.type).room;
      const room: DeskRoom = home === "command" ? "bay" : home;
      const idx = this.claim(room, a, byId);
      if (idx < 0) { this.overflow[room]++; continue; }
      const prev = this.occ[room][idx];
      if (prev) this.slots.delete(prev);
      this.occ[room][idx] = a.id;
      this.slots.set(a.id, { room, index: idx });
      if (room === "bay") this.bayHigh = Math.max(this.bayHigh, idx + 1);
    }
  }

  private claim(room: DeskRoom, a: AgentView, byId: Map<string, AgentView>) {
    const list = this.occ[room];
    const candidates = room === "review" ? (a.type === "report" ? [3] : [0, 1, 2]) : Array.from({ length: room === "recon" ? 3 : 24 }, (_, i) => i);
    for (const i of candidates) if (list[i] === undefined) return i;
    let best = -1;
    let bestAt = "";
    for (const i of candidates) {
      const o = byId.get(list[i] ?? "");
      if (o && FINISHED.has(o.activity) && (best < 0 || (o.endedAt ?? "") < bestAt)) { best = i; bestAt = o.endedAt ?? ""; }
    }
    return best;
  }

  has(id: string) { return id === "lead" || this.slots.has(id); }

  pos(id: string): Pos | undefined {
    if (id === "lead") return LEAD;
    const slot = this.slots.get(id);
    if (!slot) return undefined;
    if (slot.room === "recon") return { x: R.recon.x + (R.recon.w * (2 * slot.index + 1)) / 6, y: 376, s: 0.9 };
    if (slot.room === "review") return { x: R.review.x + (R.review.w * (2 * slot.index + 1)) / 8, y: 391, s: 0.72 };
    const g = bayGrid(this.bayHigh);
    const c = slot.index % g.cols;
    const r = Math.floor(slot.index / g.cols);
    return { x: R.bay.x + (R.bay.w * (2 * c + 1)) / (2 * g.cols), y: g.y0 + r * g.dy, s: g.s };
  }
}

/** Walk in from the door, along the corridor, hop the wire, up to the desk. */
function walkPlan(to: Pos) {
  const across = to.x - DOOR_X;
  const up = LANE - to.y;
  const len = across + up;
  return { across, up, len, dur: Math.min(1.9, Math.max(0.9, len / 620)) };
}

const WALL_COLS = 3;
const WALL_ROWS = 5;
const CARD_W = 86;
const CARD_H = 36;
function cardPos(i: number) {
  const slot = Math.min(i, WALL_COLS * WALL_ROWS - 1);
  const c = slot % WALL_COLS;
  const r = Math.floor(slot / WALL_COLS);
  return { x: R.wall.x + 11 + c * (CARD_W + 8), y: R.wall.y + 40 + r * (CARD_H + 6) };
}

type P = { x: number; y: number };
const quad = (a: P, c: P, b: P, u: number): P => ({ x: (1 - u) ** 2 * a.x + 2 * (1 - u) * u * c.x + u * u * b.x, y: (1 - u) ** 2 * a.y + 2 * (1 - u) * u * c.y + u * u * b.y });
const dquad = (a: P, c: P, b: P, u: number): P => ({ x: 2 * (1 - u) * (c.x - a.x) + 2 * u * (b.x - c.x), y: 2 * (1 - u) * (c.y - a.y) + 2 * u * (b.y - c.y) });
const arcCtl = (a: P, b: P, lift = 70): P => ({ x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - lift - Math.abs(b.x - a.x) * 0.1 });

// ---------- scene pieces ----------

function RoomBox({ r, label, accent, right, tiles }: { r: Rect; label: string; accent: string; right?: string; tiles: string }) {
  const strip = `M ${r.x} ${r.y + 14} Q ${r.x} ${r.y} ${r.x + 14} ${r.y} H ${r.x + r.w - 14} Q ${r.x + r.w} ${r.y} ${r.x + r.w} ${r.y + 14} V ${r.y + 26} H ${r.x} Z`;
  return (
    <g>
      <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={14} fill="var(--floor-tile)" />
      <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={14} fill={`url(#${tiles})`} opacity={0.6} />
      <path d={strip} fill="var(--wall)" />
      <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={14} fill="none" stroke="var(--floor-grid)" strokeWidth={2} />
      <circle cx={r.x + 16} cy={r.y + 13} r={3.5} fill={accent} />
      <text x={r.x + 26} y={r.y + 17.5} fill="var(--muted-foreground)" style={{ font: "600 11.5px var(--font-sans)", letterSpacing: "0.14em" }}>{label.toUpperCase()}</text>
      {right ? <text x={r.x + r.w - 14} y={r.y + 17.5} textAnchor="end" fill="var(--muted-foreground)" style={{ font: "500 11.5px var(--font-sans)" }}>{right}</text> : null}
    </g>
  );
}

function Plant({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} aria-hidden>
      <ellipse cx={0} cy={2} rx={13} ry={3} fill="var(--shadow)" />
      <ellipse cx={-7} cy={-24} rx={6} ry={12} fill="#2F7A57" transform="rotate(-24 -7 -24)" />
      <ellipse cx={7} cy={-25} rx={6} ry={12} fill="#3A9468" transform="rotate(22 7 -25)" />
      <ellipse cx={0} cy={-30} rx={5.5} ry={13} fill="#47A877" />
      <path d="M -9 -12 h 18 l -2.5 14 h -13 z" fill="#B36400" />
      <rect x={-10} y={-14} width={20} height={4} rx={2} fill="#E68300" />
    </g>
  );
}

function Scene({ tiles }: { tiles: string }) {
  return (
    <g>
      <rect width={FLOOR_W} height={FLOOR_H} fill="var(--floor)" />
      <rect x={R.corridor.x} y={R.corridor.y} width={R.corridor.w} height={R.corridor.h} rx={16} fill="var(--floor-tile)" opacity={0.55} />
      <rect x={R.corridor.x} y={R.corridor.y} width={R.corridor.w} height={R.corridor.h} rx={16} fill="none" stroke="var(--floor-grid)" strokeWidth={2} strokeDasharray="10 8" />
      {/* doorway in the corridor's left wall: new agents walk in through here */}
      <rect x={0} y={524} width={24} height={52} fill="var(--floor)" />
      <rect x={0} y={524} width={24} height={52} fill="var(--floor-tile)" opacity={0.55} />
      <rect x={0} y={519} width={27} height={5} rx={2.5} fill="var(--wall)" />
      <rect x={0} y={576} width={27} height={5} rx={2.5} fill="var(--wall)" />
      <path d="M 5 544 l 6 6 l -6 6 M 12 544 l 6 6 l -6 6" fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" opacity={0.8} />
      <text x={30} y={596} fill="var(--muted-foreground)" style={{ font: "600 10.5px var(--font-sans)", letterSpacing: "0.14em" }} opacity={0.8}>WAY IN</text>
      <Plant x={298} y={574} s={0.9} />
      <Plant x={794} y={574} s={0.9} />
      <text x={(WIRE.x1 + WIRE.x2) / 2} y={WIRE.y + 34} textAnchor="middle" fill="var(--muted-foreground)" style={{ font: "500 11.5px var(--font-sans)" }} opacity={0.75}>
        A confirmed bug trips the wire
      </text>
      <defs>
        <pattern id={tiles} width={28} height={28} patternUnits="userSpaceOnUse">
          <path d="M 28 0 L 0 0 0 28" fill="none" stroke="var(--floor-grid)" strokeWidth={1} />
        </pattern>
      </defs>
    </g>
  );
}

function MissionScreen({ features, flows, agents, bugs, budgetPct }: { features?: number; flows?: number; agents: number; bugs: number; budgetPct?: number }) {
  const x = 168, y = 52, w = 110, h = 166;
  const stat = (yy: number, n: number | undefined, label: string, color: string) => (
    <g>
      <text x={x + 12} y={yy} fill={color} style={{ font: "700 21px var(--font-display)" }}>{n ?? "-"}</text>
      <text x={x + 44} y={yy} fill="#C9D1DC" style={{ font: "500 12px var(--font-sans)" }}>{label}</text>
    </g>
  );
  return (
    <g>
      <rect x={x - 4} y={y - 4} width={w + 8} height={h + 8} rx={12} fill="var(--desk)" />
      <rect x={x} y={y} width={w} height={h} rx={9} fill="var(--screen)" />
      <text x={x + 12} y={y + 21} fill="#8A93A3" style={{ font: "600 10.5px var(--font-sans)", letterSpacing: "0.14em" }}>MISSION</text>
      {stat(y + 52, features, "features", "#FFB347")}
      {stat(y + 82, flows, "flows", "#FFB347")}
      {stat(y + 112, agents, "agents", "#22C7F0")}
      {stat(y + 142, bugs, "bugs", "#F87171")}
      {budgetPct !== undefined ? (
        <g>
          <rect x={x + 12} y={y + 152} width={w - 24} height={3} rx={1.5} fill="#252B35" />
          <rect x={x + 12} y={y + 152} width={(w - 24) * Math.min(1, budgetPct)} height={3} rx={1.5} fill={budgetPct > 0.85 ? "#EF4444" : "#FF9F1C"} />
        </g>
      ) : null}
    </g>
  );
}

const TYPE_COLOR: Record<string, string> = { bug: "var(--fail)", needs_review: "var(--review)", observation: "var(--signal)" };

const WallCard = React.memo(function WallCard({ id, type, severity, dup, x, y, appear, wiggle, flash, more, onSelect }: {
  id: string; type: string; severity?: string; dup?: string; x: number; y: number; appear?: number; wiggle?: number; flash?: number; more?: number; onSelect?: (id: string) => void;
}) {
  const reduce = useReducedMotion();
  const [delay] = React.useState(() => (reduce || appear === undefined ? null : Math.max(0, 0.8 - (Date.now() - appear) / 1000)));
  const sev = severity ? SEV_COLOR[severity] : undefined;
  const color = type === "bug" ? sev ?? "var(--fail)" : TYPE_COLOR[type] ?? "var(--border)";
  const sub = more ? "on the board" : dup ? `dup of ${dup}` : type === "bug" ? severity ?? "Bug" : type === "needs_review" ? "Needs review" : "Observation";
  const wiggling = !reduce && wiggle !== undefined && Date.now() - wiggle < 1200;
  const flashing = flash !== undefined && Date.now() - flash < 1600;
  return (
    <g transform={`translate(${x} ${y})`} role={onSelect && !more ? "button" : undefined} tabIndex={onSelect && !more ? 0 : undefined} aria-label={more ? `${more} more findings` : `${id}: ${sub}`}
      onClick={onSelect && !more ? () => onSelect(id) : undefined} onKeyDown={onSelect && !more ? (e) => { if (e.key === "Enter") onSelect(id); } : undefined}
      style={{ cursor: onSelect && !more ? "pointer" : undefined, outline: "none" }}>
      <motion.g initial={delay !== null ? { scale: 0.2, opacity: 0, rotate: -14 } : false} animate={{ scale: 1, opacity: dup ? 0.45 : 1, rotate: 0 }}
        transition={{ type: "spring", stiffness: 520, damping: 17, delay: delay ?? 0 }} style={{ transformBox: "fill-box", transformOrigin: "50% 0%" }}>
        <motion.g key={wiggling ? `w${wiggle}` : "still"} animate={wiggling ? { rotate: [0, -7, 6, -3, 0] } : { rotate: 0 }} transition={{ duration: 0.6 }} style={{ transformBox: "fill-box", transformOrigin: "50% 0%" }}>
          {flashing ? (
            <motion.rect key={`f${flash}`} x={-5} y={-5} width={CARD_W + 10} height={CARD_H + 10} rx={10} fill={color} initial={{ opacity: 0 }} animate={{ opacity: [0, 0.75, 0] }} transition={{ duration: 1.4, ease: "easeOut" }} />
          ) : null}
          <rect width={CARD_W} height={CARD_H} rx={6} fill="var(--card)" stroke={more ? "var(--border)" : color} strokeWidth={type === "bug" && !dup ? 1.8 : 1.1}
            strokeDasharray={type === "needs_review" && !more ? "4 3" : undefined} />
          {!more ? <rect x={0} y={4} width={3.5} height={CARD_H - 8} rx={1.75} fill={color} /> : null}
          <circle cx={CARD_W / 2} cy={0} r={3} fill="var(--primary)" />
          {more ? (
            <text x={CARD_W / 2} y={22} textAnchor="middle" fill="var(--foreground)" style={{ font: "700 13px var(--font-display)" }}>+{more}</text>
          ) : (
            <>
              <text x={10} y={16} fill="var(--foreground)" style={{ font: "700 12.5px var(--font-mono)" }}>{id}</text>
              <text x={10} y={30} fill={type === "bug" && !dup ? "var(--foreground)" : "var(--muted-foreground)"} style={{ font: `${type === "bug" && !dup ? 600 : 500} 11.5px var(--font-sans)` }}>{sub}</text>
            </>
          )}
        </motion.g>
      </motion.g>
    </g>
  );
});

// ---------- one-shot effects ----------

function Plane({ from, to, color, dur = 0.95 }: { from: P; to: P; color: string; dur?: number }) {
  const t = useMotionValue(0);
  const c = arcCtl(from, to);
  const x = useTransform(t, (u) => quad(from, c, to, u).x);
  const y = useTransform(t, (u) => quad(from, c, to, u).y);
  const rotate = useTransform(t, (u) => { const d = dquad(from, c, to, u); return (Math.atan2(d.y, d.x) * 180) / Math.PI; });
  const trail = useTransform(t, (u) => {
    const q = { x: from.x + (c.x - from.x) * u, y: from.y + (c.y - from.y) * u };
    const b = quad(from, c, to, u);
    return `M ${from.x} ${from.y} Q ${q.x} ${q.y} ${b.x} ${b.y}`;
  });
  const opacity = useTransform(t, [0, 0.82, 1], [1, 1, 0]);
  React.useEffect(() => {
    const ctl = animate(t, 1, { duration: dur, ease: [0.35, 0, 0.25, 1] });
    return () => ctl.stop();
  }, [t, dur]);
  return (
    <motion.g style={{ opacity }} pointerEvents="none" data-fx="plane">
      <motion.path d={trail} fill="none" stroke={color} strokeWidth={1.8} strokeDasharray="5 6" strokeLinecap="round" opacity={0.8} />
      <motion.g style={{ x, y }}>
        <motion.g style={{ rotate }}>
          <path d="M 11 0 L -8 -7 L -3.5 0 L -8 7 Z" fill={color} />
          <path d="M 11 0 L -3.5 0 L -8 7 Z" fill="#000" opacity={0.25} />
        </motion.g>
      </motion.g>
    </motion.g>
  );
}

function CardFlight({ from, to, color, dur = 0.82 }: { from: P; to: P; color: string; dur?: number }) {
  const t = useMotionValue(0);
  const c = arcCtl(from, to, 90);
  const x = useTransform(t, (u) => quad(from, c, to, u).x);
  const y = useTransform(t, (u) => quad(from, c, to, u).y);
  const rotate = useTransform(t, [0, 1], [-28, 0]);
  const scale = useTransform(t, [0, 1], [0.45, 1]);
  const opacity = useTransform(t, [0, 0.08, 0.92, 1], [0, 1, 1, 0]);
  React.useEffect(() => {
    const ctl = animate(t, 1, { duration: dur, ease: [0.4, 0, 0.2, 1] });
    return () => ctl.stop();
  }, [t, dur]);
  return (
    <motion.g style={{ x, y, opacity }} pointerEvents="none" data-fx="card">
      <motion.g style={{ rotate, scale }}>
        <rect x={-CARD_W / 2} y={-CARD_H / 2} width={CARD_W} height={CARD_H} rx={6} fill="var(--card)" stroke={color} strokeWidth={1.6} />
        <rect x={-CARD_W / 2} y={-CARD_H / 2 + 4} width={3.5} height={CARD_H - 8} rx={1.75} fill={color} />
        <rect x={-CARD_W / 2 + 10} y={-8} width={34} height={4} rx={2} fill="var(--muted-foreground)" opacity={0.6} />
        <rect x={-CARD_W / 2 + 10} y={2} width={48} height={3.5} rx={1.75} fill="var(--muted-foreground)" opacity={0.35} />
      </motion.g>
    </motion.g>
  );
}

function Walker({ to, color, lead }: { to: Pos; color: string; lead?: boolean }) {
  const plan = walkPlan(to);
  const p = useMotionValue(0);
  const at = (u: number) => {
    const d = u * plan.len;
    if (d <= plan.across) return { x: DOOR_X + d, y: LANE };
    const yy = LANE - (d - plan.across);
    const gap = Math.abs(yy - WIRE.y);
    const hop = gap < 24 ? Math.sin(((24 - gap) / 24) * (Math.PI / 2)) * 15 : 0;
    return { x: to.x, y: yy - hop };
  };
  const x = useTransform(p, (u) => at(u).x);
  const y = useTransform(p, (u) => at(u).y);
  const opacity = useTransform(p, [0, 0.05, 0.93, 1], [0, 1, 1, 0]);
  React.useEffect(() => {
    const ctl = animate(p, 1, { duration: plan.dur, ease: "linear" });
    return () => ctl.stop();
  }, [p, plan.dur]);
  return (
    <motion.g style={{ x, y, opacity }} pointerEvents="none" data-fx="walker">
      <g transform={`scale(${to.s})`}><WalkingBot color={color} lead={lead} /></g>
    </motion.g>
  );
}

function ReviewBeam({ from, to }: { from: P; to: P }) {
  return (
    <motion.line data-fx="beam" x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--amber-200)" strokeWidth={1.8} strokeLinecap="round" pointerEvents="none"
      initial={{ pathLength: 0, opacity: 0.95 }} animate={{ pathLength: 1, opacity: [0.95, 0.95, 0] }} transition={{ pathLength: { duration: 0.45, ease: "easeOut" }, opacity: { duration: 1.2, times: [0, 0.6, 1] } }} />
  );
}

// ---------- the floor ----------

export interface QAFloorProps {
  model: RunModel;
  version: number;
  runId: string;
  budgetUsd?: number | null;
  selectedAgent?: string;
  onSelectAgent?: (id: string) => void;
  onSelectFinding?: (id: string) => void;
  className?: string;
}

export function QAFloor({ model, version, runId, budgetUsd, selectedAgent, onSelectAgent, onSelectFinding, className }: QAFloorProps) {
  const reduce = useReducedMotion();
  const tiles = `tw-tiles${React.useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  // One layout per model instance: a replay that seeks backwards builds a new model and
  // hands out the same desks again in the same order.
  const layoutRef = React.useRef<{ model: RunModel; layout: FloorLayout } | null>(null);
  if (layoutRef.current?.model !== model) layoutRef.current = { model, layout: new FloorLayout() };
  const layout = layoutRef.current.layout;
  const team = model.team;
  layout.update(team);
  void version;

  const findings = model.findings as MergedFinding[];
  const cardIndex = new Map(findings.map((f, i) => [f.id, i]));
  const now = Date.now();
  const fresh: Moment[] = [];
  for (let i = model.moments.length - 1; i >= 0 && now - model.moments[i].wall < 3000; i--) fresh.push(model.moments[i]);
  fresh.reverse();
  const within = (m: Moment, ms: number) => now - m.wall < ms;

  const desks = team
    .map((a) => ({ a, p: layout.pos(a.id) }))
    .filter((d): d is { a: AgentView; p: Pos } => !!d.p)
    .sort((m, n) => m.p.y - n.p.y || m.p.x - n.p.x);

  const deskTop = (id: string): P | undefined => { const p = layout.pos(id); return p ? { x: p.x + 21 * p.s, y: p.y - 26 * p.s } : undefined; };
  const cardCenter = (fid: string): P | undefined => { const i = cardIndex.get(fid); if (i === undefined) return undefined; const c = cardPos(i); return { x: c.x + CARD_W / 2, y: c.y + CARD_H / 2 }; };

  const bugs = findings.filter((f) => f.type === "bug" && !f.duplicateOf);
  const toReview = findings.filter((f) => f.type === "needs_review" && !f.duplicateOf).length;
  const testers = team.filter((a) => roleOf(a.type).room === "bay");
  const busyBay = testers.filter((a) => ACTIVITY[a.activity].busy).length;
  const doneBay = testers.filter((a) => a.activity === "done").length;
  const lastSnap = [...fresh].reverse().find((m) => m.kind === "snap" && within(m, 2400)) as Extract<Moment, { kind: "snap" }> | undefined;
  const snapX = lastSnap ? layout.pos(lastSnap.agentId)?.x : undefined;
  const lastCardFlash = new Map<string, number>();
  const lastWiggle = new Map<string, number>();
  for (const m of fresh) {
    if (m.kind === "snap") lastCardFlash.set(m.findingId, m.wall);
    if (m.kind === "review") lastWiggle.set(m.findingId, m.wall);
  }
  const shownCards = findings.length > WALL_COLS * WALL_ROWS ? findings.slice(0, WALL_COLS * WALL_ROWS - 1) : findings;
  const extra = findings.length - shownCards.length;
  const lead = model.agents.get("lead");

  return (
    <svg viewBox={`0 0 ${FLOOR_W} ${FLOOR_H}`} className={className} role="group" aria-label="QA Floor: the team at work" style={{ display: "block" }}>
      <Scene tiles={tiles} />
      <RoomBox r={R.command} label="Command" accent="#FF9F1C" tiles={tiles} right={lead?.model?.replace(/^claude-/, "") ?? model.models?.lead?.model?.replace(/^claude-/, "")} />
      <RoomBox r={R.recon} label="Recon" accent="#38BDF8" tiles={tiles} right={layout.overflow.recon ? `+${layout.overflow.recon} waiting` : undefined} />
      <RoomBox r={R.bay} label="Testing bay" accent="#8B5CF6" tiles={tiles}
        right={testers.length ? `${busyBay} busy · ${doneBay} done${layout.overflow.bay ? ` · +${layout.overflow.bay} waiting` : ""}` : "empty for now"} />
      <RoomBox r={R.wall} label="Findings board" accent="#EF4444" tiles={tiles} right={findings.length ? `${bugs.length} bugs · ${toReview} to review` : undefined} />
      <RoomBox r={R.review} label="Review & report" accent="#FFD27A" tiles={tiles} right={layout.overflow.review ? `+${layout.overflow.review} waiting` : undefined} />

      <MissionScreen features={model.plan?.features} flows={model.plan?.criticalFlows} agents={Math.max(0, team.length - 1)} bugs={bugs.length}
        budgetPct={budgetUsd ? model.costUsd / budgetUsd : undefined} />

      {findings.length === 0 ? (
        <text x={R.wall.x + R.wall.w / 2} y={R.wall.y + 136} textAnchor="middle" fill="var(--muted-foreground)" style={{ font: "500 12.5px var(--font-sans)" }} opacity={0.8}>
          Findings get pinned here
        </text>
      ) : null}
      {shownCards.map((f, i) => {
        const c = cardPos(i);
        return (
          <WallCard key={f.id} id={f.id} type={f.type} severity={f.severity} dup={f.duplicateOf} x={c.x} y={c.y}
            appear={model.freshAt.get(f.id)} wiggle={lastWiggle.get(f.id)} flash={lastCardFlash.get(f.id)} onSelect={onSelectFinding} />
        );
      })}
      {extra > 0 ? (() => { const c = cardPos(WALL_COLS * WALL_ROWS - 1); return <WallCard key="more" id="more" type="observation" x={c.x} y={c.y} more={extra} />; })() : null}

      <TripwireWire x1={WIRE.x1} y1={WIRE.y} x2={WIRE.x2} y2={WIRE.y} thickness={3}
        snapKey={lastSnap?.id} snapAt={snapX !== undefined ? (snapX - WIRE.x1) / (WIRE.x2 - WIRE.x1) : 0.5} />

      {desks.map(({ a, p }) => (
        <motion.g key={a.id} initial={false} animate={{ x: p.x, y: p.y }} transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 160, damping: 22 }}>
          <Workstation id={a.id} type={a.type} activity={a.activity} label={deskName(a.id, a.type)} bubble={bubbleText(a.activity, a.pending)}
            shot={a.activity === "testing" && a.shots.length ? fileUrl(runId, a.shots[a.shots.length - 1]) : undefined}
            scale={p.s} phase={(a.order * 0.61) % 2.6} enterAt={a.liveAt} arriveIn={walkPlan(p).dur} cheerAt={a.doneAt}
            selected={selectedAgent === a.id} onSelect={onSelectAgent}
            title={`${deskName(a.id, a.type)} (${roleOf(a.type).label}): ${ACTIVITY[a.activity].label}, ${a.steps}${a.stepBudget ? `/${a.stepBudget}` : ""} steps, ${money(a.costUsd)}`} />
        </motion.g>
      ))}

      {/* one-shot effects, newest on top */}
      {!reduce ? fresh.map((m) => {
        switch (m.kind) {
          case "spawn": {
            const to = layout.pos(m.agentId);
            const a = model.agents.get(m.agentId);
            if (!to || !a) return null;
            const plan = walkPlan(to);
            return (
              <g key={m.id}>
                {within(m, 1100) ? <Plane from={{ x: LEAD.x + 24, y: LEAD.y - 40 }} to={{ x: to.x, y: to.y - 30 * to.s }} color="var(--signal)" /> : null}
                {within(m, plan.dur * 1000 + 250) ? <Walker to={to} color={roleOf(a.type).color} /> : null}
              </g>
            );
          }
          case "message": case "request": {
            const p = layout.pos(m.agentId);
            if (!p || !within(m, 1100)) return null;
            const agentPt = { x: p.x, y: p.y - 40 * p.s };
            const leadPt = { x: LEAD.x + 24, y: LEAD.y - 40 };
            return m.kind === "message"
              ? <Plane key={m.id} from={leadPt} to={agentPt} color="var(--signal)" dur={0.8} />
              : <Plane key={m.id} from={agentPt} to={leadPt} color="var(--primary)" dur={0.8} />;
          }
          case "finding": {
            const from = deskTop(m.agentId);
            const to = cardCenter(m.findingId);
            if (!from || !to || !within(m, 1000)) return null;
            return <CardFlight key={m.id} from={from} to={to} color={TYPE_COLOR[m.type] ?? "var(--signal)"} />;
          }
          case "review": {
            const from = deskTop(m.agentId);
            const to = cardCenter(m.findingId);
            if (!from || !to || !within(m, 1300)) return null;
            return <ReviewBeam key={m.id} from={from} to={to} />;
          }
          case "snap": {
            const x = layout.pos(m.agentId)?.x ?? (WIRE.x1 + WIRE.x2) / 2;
            if (!within(m, 2400)) return null;
            const color = m.severity ? SEV_COLOR[m.severity] : "var(--fail)";
            return (
              <g key={m.id} data-fx="snap">
                <Burst x={x} y={WIRE.y} size={50} color={color} rays={13} seed={m.id} />
                <StampSVG x={Math.min(WIRE.x2 - 60, Math.max(WIRE.x1 + 60, x))} y={WIRE.y - 36} severity={m.severity} text={m.severity ?? "Bug"} />
              </g>
            );
          }
          default:
            return null;
        }
      }) : null}
    </svg>
  );
}
