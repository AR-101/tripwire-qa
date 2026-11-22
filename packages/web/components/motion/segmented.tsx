"use client";
// Segmented choice (a radio group): the selected pill springs between options like the
// spring tabs. Arrow keys move the choice; disabled options explain themselves in a hint.
import * as React from "react";
import { LayoutGroup, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";
import { Tip } from "@/components/ui/overlay";

export interface SegOption<T extends string> { id: T; label: React.ReactNode; hint?: string; disabled?: boolean; icon?: React.ReactNode }

export function Segmented<T extends string>({ options, value, onChange, ariaLabel, className, size = "md" }: {
  options: SegOption<T>[]; value: T; onChange: (v: T) => void; ariaLabel: string; className?: string; size?: "sm" | "md";
}) {
  const group = React.useId();
  const reduce = useReducedMotion();
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.filter((o) => !o.disabled);
  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d || !enabled.length) return;
    e.preventDefault();
    const i = enabled.findIndex((o) => o.id === value);
    const next = enabled[(i + d + enabled.length) % enabled.length];
    onChange(next.id);
    refs.current[options.indexOf(next)]?.focus();
  };
  return (
    <LayoutGroup id={group}>
      <div role="radiogroup" aria-label={ariaLabel} onKeyDown={onKey} className={cn("inline-flex flex-wrap items-center gap-0.5 rounded-[12px] border border-border bg-secondary/70 p-1", className)}>
        {options.map((o, i) => {
          const on = o.id === value;
          const btn = (
            <button key={o.id} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} aria-disabled={o.disabled || undefined}
              tabIndex={on ? 0 : -1} onClick={() => { if (!o.disabled) onChange(o.id); }}
              className={cn("relative z-10 inline-flex items-center gap-1.5 rounded-[9px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                size === "sm" ? "h-7 px-2.5 text-[12.5px]" : "h-9 px-3.5 text-[13px]",
                o.disabled ? "cursor-not-allowed text-muted-foreground/50" : on ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {on ? <motion.span layoutId="seg" className="absolute inset-0 -z-10 rounded-[9px] border border-border bg-card shadow-[0_2px_10px_-4px_rgba(0,0,0,.5)]" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 34, mass: 0.8 }} /> : null}
              {o.icon}
              {o.label}
            </button>
          );
          return o.hint ? <Tip key={o.id} content={o.hint}>{btn}</Tip> : btn;
        })}
      </div>
    </LayoutGroup>
  );
}
