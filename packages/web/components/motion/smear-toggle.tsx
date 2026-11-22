"use client";
// Smear toggle: the knob stretches along its path like an animation smear frame, then snaps
// round. A faint trail is left behind for a beat. Reduced motion: a plain slide.
import { motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

export function SmearToggle({ checked, onChange, label, disabled, className, id }: {
  checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; disabled?: boolean; className?: string; id?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <label className={cn("inline-flex cursor-pointer items-center gap-2.5 select-none", disabled && "cursor-not-allowed opacity-50", className)}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-200", checked ? "border-amber-500 bg-primary" : "border-border bg-secondary")}
      >
        {!reduce ? (
          <motion.span
            key={String(checked)}
            aria-hidden
            className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full"
            style={{ left: checked ? 4 : 18, width: 18, background: checked ? "linear-gradient(90deg, transparent, rgba(255,255,255,.55))" : "linear-gradient(270deg, transparent, var(--muted-foreground))" }}
            initial={{ opacity: 0.0, scaleX: 0.3 }}
            animate={{ opacity: [0, 0.7, 0], scaleX: [0.3, 1, 0.2] }}
            transition={{ duration: 0.32, ease: "easeOut" }}
          />
        ) : null}
        <motion.span
          aria-hidden
          className={cn("absolute left-0.5 top-0.5 block size-[18px] rounded-full shadow-[0_2px_6px_rgba(0,0,0,.35)]", checked ? "bg-white" : "bg-muted-foreground")}
          style={{ originX: checked ? 1 : 0 }}
          animate={reduce ? { x: checked ? 20 : 0 } : { x: checked ? 20 : 0, scaleX: [1, 1.75, 0.86, 1], scaleY: [1, 0.78, 1.08, 1] }}
          transition={reduce ? { duration: 0.15 } : { x: { type: "spring", stiffness: 520, damping: 26 }, scaleX: { duration: 0.34, times: [0, 0.3, 0.7, 1] }, scaleY: { duration: 0.34, times: [0, 0.3, 0.7, 1] } }}
        />
      </button>
      {label ? <span className="text-sm">{label}</span> : null}
    </label>
  );
}
