"use client";
// Streak toasts: they shoot in from the right edge with speed lines, skewed like a fast
// pan, then settle with a small overshoot. Reduced motion: a plain fade.
import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { AlertTriangle, CheckCircle2, Info, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "info" | "success" | "error" | "bug";
interface Toast { id: number; title: string; body?: string; tone: Tone }
const Ctx = React.createContext<(t: Omit<Toast, "id">) => void>(() => {});

export const useToast = () => React.useContext(Ctx);

const TONE: Record<Tone, { icon: React.ReactNode; bar: string }> = {
  info: { icon: <Info />, bar: "var(--signal)" },
  success: { icon: <CheckCircle2 />, bar: "var(--pass)" },
  error: { icon: <AlertTriangle />, bar: "var(--fail)" },
  bug: { icon: <Zap />, bar: "var(--primary)" },
};

export function Toaster({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const reduce = useReducedMotion();
  const push = React.useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), t.tone === "error" ? 7000 : 4200);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[360px] flex-col gap-2" aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div key={t.id} layout
              initial={reduce ? { opacity: 0 } : { x: 420, skewX: -16, opacity: 0.6 }}
              animate={reduce ? { opacity: 1 } : { x: 0, skewX: 0, opacity: 1 }}
              exit={reduce ? { opacity: 0 } : { x: 80, opacity: 0, scale: 0.96 }}
              transition={reduce ? { duration: 0.15 } : { type: "spring", stiffness: 420, damping: 24 }}
              className="pointer-events-auto relative overflow-visible">
              {!reduce ? (
                <motion.div aria-hidden className="absolute -right-24 top-1/2 flex -translate-y-1/2 flex-col gap-1.5"
                  initial={{ opacity: 0.9, scaleX: 1 }} animate={{ opacity: 0, scaleX: 0.2 }} transition={{ duration: 0.45, ease: "easeOut" }} style={{ originX: 0 }}>
                  {[56, 80, 40].map((w, i) => <span key={i} className="block h-[2px] rounded-full" style={{ width: w, background: TONE[t.tone].bar }} />)}
                </motion.div>
              ) : null}
              <div className={cn("flex items-start gap-3 rounded-[14px] border border-border bg-popover/95 px-4 py-3 shadow-[0_16px_40px_-12px_rgba(0,0,0,.6)] backdrop-blur")}
                style={{ borderLeft: `3px solid ${TONE[t.tone].bar}` }}>
                <span className="mt-0.5 [&_svg]:size-4" style={{ color: TONE[t.tone].bar }}>{TONE[t.tone].icon}</span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{t.title}</div>
                  {t.body ? <div className="mt-0.5 text-[13px] text-muted-foreground">{t.body}</div> : null}
                </div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}
