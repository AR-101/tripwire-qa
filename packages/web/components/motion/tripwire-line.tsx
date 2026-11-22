"use client";
// The Tripwire line: a taut amber wire between two posts. When `snapKey` changes it snaps
// at `snapAt` (0..1): the halves recoil and droop, the wire flashes red, then it springs
// back taut with a twang. Reduced motion: the wire only flashes.
import * as React from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";

const AMBER = "#FFC234";
const RED = "#FF5A5F";

function wirePath(x1: number, y1: number, x2: number, y2: number, p: number, g: number, w: number) {
  if (g < 0.03) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2 + w;
    return `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`;
  }
  const sx = x1 + (x2 - x1) * p;
  const sy = y1 + (y2 - y1) * p;
  const L = sx - x1;
  const R = x2 - sx;
  const droop = 30 * g;
  const le = { x: sx - L * 0.5 * g - 4, y: sy + droop };
  const lc = { x: x1 + (le.x - x1) * 0.6, y: y1 + droop * 0.1 };
  const re = { x: sx + R * 0.5 * g + 4, y: sy + droop };
  const rc = { x: x2 - (x2 - re.x) * 0.6, y: y2 + droop * 0.1 };
  return `M ${x1} ${y1} Q ${lc.x} ${lc.y} ${le.x} ${le.y} M ${x2} ${y2} Q ${rc.x} ${rc.y} ${re.x} ${re.y}`;
}

export interface WireProps { x1: number; y1: number; x2: number; y2: number; snapKey?: string | number; snapAt?: number; thickness?: number; posts?: boolean; onSnap?: (x: number, y: number) => void }

/** SVG group version, for the QA Floor. */
export function TripwireWire({ x1, y1, x2, y2, snapKey, snapAt = 0.5, thickness = 3, posts = true, onSnap }: WireProps) {
  const reduce = useReducedMotion();
  const gap = useMotionValue(0);
  const wob = useMotionValue(0);
  const heat = useMotionValue(0);
  const at = React.useRef(snapAt);
  const first = React.useRef(true);
  const d = useTransform<number, string>([gap, wob], ([g, w]) => wirePath(x1, y1, x2, y2, at.current, g, w));
  const stroke = useTransform(heat, [0, 1], [AMBER, RED]);
  const glow = useTransform(heat, [0, 1], ["drop-shadow(0 0 3px rgba(255,194,52,.55))", "drop-shadow(0 0 7px rgba(255,90,95,.9))"]);

  React.useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (snapKey === undefined) return;
    at.current = Math.max(0.06, Math.min(0.94, snapAt));
    onSnap?.(x1 + (x2 - x1) * at.current, y1 + (y2 - y1) * at.current);
    let cancelled = false;
    const run = async () => {
      if (reduce) {
        heat.set(1);
        await animate(heat, 0, { duration: 0.9, delay: 0.4 });
        return;
      }
      heat.set(1);
      gap.set(0.05);
      await animate(gap, 1, { duration: 0.2, ease: [0.2, 0.9, 0.3, 1.25] });
      await new Promise((r) => setTimeout(r, 700));
      if (cancelled) return;
      void animate(heat, 0, { duration: 0.5 });
      await animate(gap, 0, { type: "spring", stiffness: 240, damping: 16 });
      if (cancelled) return;
      wob.set(9);
      await animate(wob, 0, { type: "spring", stiffness: 420, damping: 5 });
    };
    void run();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapKey]);

  return (
    <g>
      {posts ? (
        <>
          <rect x={x1 - 5} y={y1 - 16} width={10} height={32} rx={5} fill="var(--desk-top)" stroke="var(--border)" />
          <rect x={x2 - 5} y={y2 - 16} width={10} height={32} rx={5} fill="var(--desk-top)" stroke="var(--border)" />
        </>
      ) : null}
      <motion.path d={d} fill="none" strokeWidth={thickness} strokeLinecap="round" style={{ stroke, filter: glow }} />
      <circle cx={x1} cy={y1} r={thickness + 1.4} fill={AMBER} />
      <circle cx={x2} cy={y2} r={thickness + 1.4} fill={AMBER} />
    </g>
  );
}

/** HTML version: fills its container's width (headers, the kit page). */
export function TripwireLine({ height = 44, snapKey, snapAt, className, inset = 14 }: { height?: number; snapKey?: string | number; snapAt?: number; className?: string; inset?: number }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [w, setW] = React.useState(0);
  React.useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={className} style={{ height }} aria-hidden>
      {w > 0 ? (
        <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} className="overflow-visible">
          <TripwireWire key={w} x1={inset} y1={height / 2 - 6} x2={w - inset} y2={height / 2 - 6} snapKey={snapKey} snapAt={snapAt} />
        </svg>
      ) : null}
    </div>
  );
}
