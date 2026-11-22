"use client";
// Spring tabs: the selected pill springs across (shared layout animation), with an amber
// underline that lags a little behind it so the move reads as a stretch. Arrow keys move
// between tabs. Panels cross-fade.
import * as React from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

export interface TabDef { id: string; label: React.ReactNode; count?: number | string; icon?: React.ReactNode }

export function SpringTabs({ tabs, value, onChange, className, size = "md" }: { tabs: TabDef[]; value: string; onChange: (id: string) => void; className?: string; size?: "sm" | "md" }) {
  const group = React.useId();
  const reduce = useReducedMotion();
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + tabs.length) % tabs.length;
    onChange(tabs[n].id);
    refs.current[n]?.focus();
  };
  const spring = reduce ? { duration: 0 } : { type: "spring" as const, stiffness: 420, damping: 24, mass: 0.9 };
  return (
    <LayoutGroup id={group}>
      <div role="tablist" className={cn("relative inline-flex items-center gap-0.5 rounded-full border border-border bg-secondary/80 p-1", className)}>
        {tabs.map((t, i) => {
          const on = t.id === value;
          return (
            <button
              key={t.id}
              ref={(el) => { refs.current[i] = el; }}
              role="tab"
              type="button"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              onKeyDown={(e) => onKey(e, i)}
              onClick={() => onChange(t.id)}
              className={cn("relative z-10 inline-flex items-center gap-1.5 rounded-full font-semibold outline-none transition-colors", size === "sm" ? "h-7 px-3 text-[12.5px]" : "h-9 px-4 text-[13px]", on ? "text-pill-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {on ? (
                <>
                  <motion.span layoutId="pill" className="absolute inset-0 -z-10 rounded-full bg-pill shadow-[0_6px_18px_-8px_rgba(0,0,0,.6)]" transition={spring} />
                </>
              ) : null}
              {t.icon}
              <span>{t.label}</span>
              {t.count !== undefined ? <span className={cn("rounded-full px-1.5 text-[11px] tabular", on ? "bg-pill-foreground/12" : "bg-border/70")}>{t.count}</span> : null}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}

export function TabPanel({ id, value, children, className }: { id: string; value: string; children: React.ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      {id === value ? (
        <motion.div key={id} role="tabpanel" className={className}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.985, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}>
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
