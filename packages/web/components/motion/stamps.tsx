"use client";
// Severity stamp and verdict reveal: the two "this matters" moments.
// The stamp slams down (big, tilted, then settles with a thud); the verdict wipes in with
// slow rays behind it and the taut line drawn under it. Both calm down for reduced motion.
import { motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

export const SEV_COLOR: Record<string, string> = {
  Critical: "var(--sev-critical)", High: "var(--sev-high)", Medium: "var(--sev-medium)", Low: "var(--sev-low)",
};

export function SeverityStamp({ severity, text, size = "md", animate = true, className }: { severity?: string; text?: string; size?: "sm" | "md" | "lg"; animate?: boolean; className?: string }) {
  const reduce = useReducedMotion();
  const color = SEV_COLOR[severity ?? ""] ?? "var(--review)";
  const sz = { sm: "text-[10px] px-1.5 py-[1px] border-2", md: "text-[12px] px-2 py-0.5 border-[2.5px]", lg: "text-[22px] px-3.5 py-1 border-[3.5px]" }[size];
  return (
    <motion.span
      className={cn("inline-flex select-none items-center rounded-[6px] font-display font-bold uppercase tracking-[0.14em]", sz, className)}
      style={{ color, borderColor: color, boxShadow: `inset 0 0 0 2px var(--card), inset 0 0 0 3.5px color-mix(in oklab, ${color} 55%, transparent)`, rotate: -7 }}
      initial={animate && !reduce ? { scale: 2.6, rotate: -24, opacity: 0 } : false}
      animate={{ scale: 1, rotate: -7, opacity: 1 }}
      transition={{ type: "spring", stiffness: 720, damping: 16, mass: 0.7 }}
    >
      {text ?? severity ?? "Review"}
    </motion.span>
  );
}

/** SVG version for the floor: slams down at (x, y), holds, fades. */
export function StampSVG({ x, y, severity, text }: { x: number; y: number; severity?: string; text?: string }) {
  const reduce = useReducedMotion();
  const color = SEV_COLOR[severity ?? ""] ?? "var(--review)";
  const label = (text ?? severity ?? "BUG").toUpperCase();
  const w = Math.max(92, label.length * 13 + 26);
  return (
    <motion.g
      style={{ transformBox: "fill-box", transformOrigin: "center" }}
      initial={reduce ? { opacity: 0 } : { scale: 2.8, rotate: -26, opacity: 0 }}
      animate={reduce ? { opacity: [0, 1, 1, 0] } : { scale: [2.8, 1, 1, 0.96], rotate: [-26, -8, -8, -8], opacity: [0, 1, 1, 0] }}
      transition={{ duration: 2.1, times: [0, 0.12, 0.82, 1], ease: "easeOut" }}
    >
      <rect x={x - w / 2} y={y - 19} width={w} height={38} rx={7} fill="var(--card)" fillOpacity={0.88} stroke={color} strokeWidth={3.5} />
      <rect x={x - w / 2 + 5} y={y - 14} width={w - 10} height={28} rx={4} fill="none" stroke={color} strokeOpacity={0.55} strokeWidth={1.5} />
      <text x={x} y={y + 7} textAnchor="middle" fill={color} style={{ font: "700 19px var(--font-display)", letterSpacing: "0.14em" }}>{label}</text>
    </motion.g>
  );
}

const VERDICT_TONE: Record<string, string> = {
  Ready: "var(--pass)", PASS: "var(--pass)",
  "Ready with risks": "var(--review)", WARN: "var(--review)",
  "Not ready": "var(--fail)", FAIL: "var(--fail)",
  Incomplete: "var(--not-run)",
};
export const verdictColor = (v?: string | null) => VERDICT_TONE[v ?? ""] ?? "var(--not-run)";

export function VerdictReveal({ verdict, detail, className, replayKey }: { verdict: string; detail?: React.ReactNode; className?: string; replayKey?: string | number }) {
  const reduce = useReducedMotion();
  const color = verdictColor(verdict);
  return (
    <div key={replayKey} className={cn("relative overflow-hidden rounded-[18px] border border-border bg-card px-7 py-6", className)}>
      {!reduce ? (
        <motion.div aria-hidden className="pointer-events-none absolute -inset-[60%]"
          style={{ background: `repeating-conic-gradient(from 0deg, color-mix(in oklab, ${color} 16%, transparent) 0deg 5deg, transparent 5deg 15deg)`, maskImage: "radial-gradient(circle at 30% 50%, black 0%, transparent 46%)", WebkitMaskImage: "radial-gradient(circle at 30% 50%, black 0%, transparent 46%)" }}
          initial={{ opacity: 0, rotate: -20 }} animate={{ opacity: 1, rotate: 340 }} transition={{ opacity: { duration: 0.6 }, rotate: { duration: 90, ease: "linear", repeat: Infinity } }} />
      ) : null}
      <div className="relative">
        <div className="text-[12px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Verdict</div>
        <motion.div className="mt-1 inline-block font-display text-[40px] font-bold leading-none" style={{ color }}
          initial={reduce ? { opacity: 0 } : { clipPath: "inset(0 100% 0 0)", scale: 1.18, x: -6 }}
          animate={reduce ? { opacity: 1 } : { clipPath: "inset(0 0% 0 0)", scale: 1, x: 0 }}
          transition={reduce ? { duration: 0.2 } : { clipPath: { duration: 0.5, ease: [0.16, 1, 0.3, 1] }, scale: { type: "spring", stiffness: 380, damping: 13, delay: 0.32 }, x: { type: "spring", stiffness: 380, damping: 13, delay: 0.32 } }}>
          {verdict}
        </motion.div>
        <svg className="mt-2 block h-3 w-64 max-w-full overflow-visible" viewBox="0 0 256 12" aria-hidden>
          <motion.path d="M2 6 L120 6 L128 10 L136 6 L254 6" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"
            initial={{ pathLength: reduce ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, delay: 0.45, ease: "easeOut" }} />
        </svg>
        {detail ? <motion.div className="mt-3 max-w-2xl text-sm text-muted-foreground" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 }}>{detail}</motion.div> : null}
      </div>
    </div>
  );
}
