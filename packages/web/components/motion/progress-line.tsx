"use client";
// Progress as a taut line: the filled part springs forward and a spark rides the leading edge.
// Without a value it sweeps (indeterminate). Over 85% turns amber-red, matching the budget rule.
import { motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

export function ProgressLine({ value, className, tone = "amber", thick = 3, spark = true, label }: {
  value?: number; className?: string; tone?: "amber" | "pass" | "fail" | "signal"; thick?: number; spark?: boolean; label?: string;
}) {
  const reduce = useReducedMotion();
  const color = { amber: "var(--primary)", pass: "var(--pass)", fail: "var(--fail)", signal: "var(--signal)" }[tone];
  const pct = value === undefined ? undefined : Math.max(0, Math.min(1, value)) * 100;
  // The sweep travels past both ends, so clip it; a determinate line stays unclipped to keep the spark's glow.
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === undefined ? undefined : Math.round(pct)}
      className={cn("relative w-full rounded-full bg-border/70", pct === undefined && "overflow-hidden", className)} style={{ height: thick }}>
      {pct === undefined ? (
        <motion.div className="absolute top-0 h-full w-1/4 rounded-full" style={{ background: `linear-gradient(90deg, transparent, ${color}, transparent)` }}
          animate={reduce ? { opacity: [0.4, 1, 0.4] } : { left: ["-25%", "100%"] }} transition={{ duration: reduce ? 1.6 : 1.3, repeat: Infinity, ease: "easeInOut" }} />
      ) : (
        <>
          <motion.div className="absolute left-0 top-0 h-full rounded-full" style={{ background: color }}
            initial={false} animate={{ width: `${pct}%` }} transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 90, damping: 18 }} />
          {spark && pct > 0 && pct < 100 ? (
            <motion.div aria-hidden className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ width: thick * 2.6, height: thick * 2.6, background: "var(--amber-200)", boxShadow: `0 0 10px 3px ${color}` }}
              initial={false} animate={reduce ? { left: `${pct}%` } : { left: `${pct}%`, scale: [1, 1.35, 1] }}
              transition={reduce ? { duration: 0 } : { left: { type: "spring", stiffness: 90, damping: 18 }, scale: { duration: 1.1, repeat: Infinity } }} />
          ) : null}
        </>
      )}
    </div>
  );
}
