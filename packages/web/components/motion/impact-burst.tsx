"use client";
// Impact burst: strokes fly out from a point and collapse, a ring pops, sparks fall.
// Used when a bug trips the wire and on confirm buttons. Reduced motion: a soft flash.
import { motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useEffect, useRef } from "react";

interface BurstProps { x?: number; y?: number; size?: number; color?: string; rays?: number; seed?: number; onDone?: () => void }

/** SVG group version (place inside an <svg>). */
export function Burst({ x = 0, y = 0, size = 42, color = "var(--primary)", rays = 11, seed = 0, onDone }: BurstProps) {
  const reduce = useReducedMotion();
  // Callers pass inline callbacks; keep the latest one in a ref so a parent re-render
  // does not restart the timer (which would leave old bursts mounted while clicks continue).
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => done.current?.(), reduce ? 450 : 900);
    return () => clearTimeout(t);
  }, [reduce]);
  if (reduce) {
    return <motion.circle cx={x} cy={y} r={size * 0.6} fill={color} initial={{ opacity: 0.35 }} animate={{ opacity: 0 }} transition={{ duration: 0.45 }} />;
  }
  return (
    <g pointerEvents="none">
      {Array.from({ length: rays }).map((_, i) => {
        const a = (i / rays) * Math.PI * 2 + seed + (i % 3) * 0.12;
        const len = size * (0.75 + ((i * 37) % 9) / 18);
        const c = Math.cos(a), s = Math.sin(a);
        const p = (r: number) => ({ x: x + c * r, y: y + s * r });
        const a0 = p(size * 0.18), a1 = p(size * 0.45), a2 = p(len);
        return (
          <motion.line
            key={i}
            stroke={i % 4 === 0 ? "var(--amber-200)" : color}
            strokeWidth={i % 2 ? 2 : 3.2}
            strokeLinecap="round"
            initial={{ x1: a0.x, y1: a0.y, x2: a0.x, y2: a0.y, opacity: 1 }}
            animate={{ x1: [a0.x, a1.x, a2.x], y1: [a0.y, a1.y, a2.y], x2: [a0.x, a2.x, a2.x], y2: [a0.y, a2.y, a2.y], opacity: [1, 1, 0] }}
            transition={{ duration: 0.5, times: [0, 0.45, 1], ease: [0.16, 1, 0.3, 1] }}
          />
        );
      })}
      <motion.circle cx={x} cy={y} fill="none" stroke={color} strokeWidth={2.5}
        initial={{ r: size * 0.1, opacity: 0.95 }} animate={{ r: size * 0.95, opacity: 0 }} transition={{ duration: 0.45, ease: "easeOut" }} />
      <motion.circle cx={x} cy={y} fill="var(--amber-200)" initial={{ r: size * 0.32, opacity: 1 }} animate={{ r: 0, opacity: 0 }} transition={{ duration: 0.28, ease: "easeIn" }} />
      {Array.from({ length: 6 }).map((_, i) => {
        const a = -Math.PI / 2 + (i - 2.5) * 0.55 + seed;
        const dx = Math.cos(a) * size * (0.9 + (i % 3) * 0.25);
        const dy = Math.sin(a) * size * 0.8;
        return (
          <motion.circle key={`s${i}`} r={1.8 + (i % 2)} fill={i % 2 ? color : "var(--amber-200)"}
            initial={{ cx: x, cy: y, opacity: 1 }}
            animate={{ cx: [x, x + dx * 0.8, x + dx], cy: [y, y + dy, y + dy + size * 0.9], opacity: [1, 1, 0] }}
            transition={{ duration: 0.85, times: [0, 0.35, 1], ease: "easeOut" }} />
        );
      })}
    </g>
  );
}

/** HTML version: an absolutely positioned overlay at (x, y) inside a relative parent. */
export function ImpactBurst({ x, y, size = 46, color, onDone }: BurstProps & { x: number; y: number }) {
  const box = size * 3;
  return (
    <svg aria-hidden className="pointer-events-none absolute z-20 overflow-visible" style={{ left: x - box / 2, top: y - box / 2, width: box, height: box }} viewBox={`${-box / 2} ${-box / 2} ${box} ${box}`}>
      <Burst size={size} color={color} onDone={onDone} />
    </svg>
  );
}
