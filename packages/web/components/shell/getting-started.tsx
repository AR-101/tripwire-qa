"use client";
// The first-run guide on the Projects page: four steps from nothing to a report. Each step
// ticks itself from what is really on this computer (a project, a model to think with, a run,
// a report), flips from dark to colour when it is done, and the next one to do gets the button.
import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, BrainCircuit, Check, FileCheck2, FolderPlus, Play, X } from "lucide-react";
import type { Project, RunSummary, Settings } from "@/lib/types";
import { useApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/lib/reduced-motion";
import { Button } from "@/components/ui/button";

type Providers = Settings & { ollama?: { reachable: boolean; models: string[] } };
const KEY = "tw-guide";

export function useGuide() {
  const [pref, setPref] = React.useState<"open" | "closed" | null>(null);
  React.useEffect(() => { try { const v = localStorage.getItem(KEY); if (v === "open" || v === "closed") setPref(v); } catch {} }, []);
  const set = (v: "open" | "closed") => { setPref(v); try { localStorage.setItem(KEY, v); } catch {} };
  return [pref, set] as const;
}

export function GettingStarted({ pref, onClose, className }: { pref: "open" | "closed" | null; onClose: () => void; className?: string }) {
  const reduce = useReducedMotion();
  const { data: projects } = useApi<Project[]>("/api/projects");
  const { data: prov } = useApi<Providers>("/api/providers");
  const { data: runs } = useApi<RunSummary[]>("/api/runs");
  const ready = projects && prov && runs;
  const brain = !!prov && (prov.providers.some((p) => p.configured && p.id !== "ollama") || !!(prov.ollama?.reachable && prov.ollama.models.length));
  const reported = runs?.find((r) => r.hasReport);
  const steps = [
    { title: "Add a site to test", body: "Give it an address you own or are allowed to test. That is the only place agents may go.", done: !!projects?.length, href: "/projects/new", cta: "Add a project", icon: FolderPlus, color: "violet" },
    { title: "Give the team a brain", body: "Paste one API key, or point at a free local model. Claude Code mode needs neither.", done: brain, href: "/settings", cta: "Open Settings", icon: BrainCircuit, color: "blue" },
    { title: "Start a run", body: "Pick how hard to look and set a spending cap. Then watch the team work.", done: !!runs?.length, href: "/runs/new", cta: "New run", icon: Play, color: "orange" },
    { title: "Read the proof", body: "Every bug comes with steps, a screenshot and a fix guide you can hand to a developer.", done: !!reported, href: reported ? `/runs/${reported.id}/report` : "/runs", cta: "Open a report", icon: FileCheck2, color: "mint" },
  ] as const;
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);
  // Until the user says otherwise: shown while there is something left to do.
  const show = pref === "open" || (pref === null && ready && next !== -1);
  return (
    <AnimatePresence initial={false}>
      {show && ready ? (
        <motion.section aria-label="Getting started" key="guide" className={cn("overflow-hidden", className)}
          initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0, y: -12 }} animate={{ opacity: 1, height: "auto", y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
          transition={{ type: "spring", stiffness: 220, damping: 26 }}>
          <div className="rounded-[26px] border border-border bg-card p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-[22px] font-semibold tracking-tight">{next === -1 ? "You know the ropes" : "Four steps to your first bug report"}</h2>
                <p className="mt-1 text-[14px] text-muted-foreground">{next === -1 ? "Everything is set up. Start a run whenever you like." : `${doneCount} of 4 done. Next up: ${steps[next].title.toLowerCase()}.`}</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Hide the guide" className="grid size-9 shrink-0 place-items-center rounded-full border border-border text-muted-foreground transition-[color,transform] hover:rotate-90 hover:text-foreground"><X className="size-4" /></button>
            </div>
            <ol className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {steps.map((s, i) => {
                const isNext = i === next;
                return (
                  <motion.li key={s.title}
                    initial={reduce ? false : { opacity: 0, y: 26, rotate: i % 2 ? 3 : -3 }} animate={{ opacity: 1, y: 0, rotate: 0 }}
                    transition={{ type: "spring", stiffness: 260, damping: 17, delay: 0.08 * i }}
                    whileHover={reduce ? undefined : { y: -5 }}
                    className={cn("relative flex min-h-[176px] flex-col overflow-hidden rounded-[22px] border p-4 transition-colors duration-700", s.done ? "border-transparent text-ink" : isNext ? "border-foreground/60 bg-secondary" : "border-border bg-secondary/50")}
                    style={s.done ? { background: `var(--v-${s.color})` } : undefined}>
                    <div className="flex items-center justify-between">
                      <span className={cn("grid size-10 place-items-center rounded-[13px]", s.done ? "bg-ink" : "bg-background")} style={{ color: `var(--v-${s.color})` }}><s.icon className="size-[19px]" /></span>
                      {s.done ? (
                        <motion.span initial={reduce ? false : { scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 420, damping: 12, delay: 0.25 + 0.08 * i }}
                          className="grid size-8 place-items-center rounded-full bg-ink text-white"><Check className="size-4" strokeWidth={3.2} /></motion.span>
                      ) : <span className={cn("font-display text-[26px] font-semibold leading-none", isNext ? "text-foreground" : "text-muted-foreground/60")}>{i + 1}</span>}
                    </div>
                    <h3 className="mt-3 font-display text-[16.5px] font-semibold leading-tight">{s.title}</h3>
                    <p className={cn("mt-1 text-[13px] leading-snug", s.done ? "text-ink/75" : "text-muted-foreground")}>{s.body}</p>
                    <div className="mt-auto pt-3">
                      {isNext ? <Button asChild size="sm"><Link href={s.href}>{s.cta} <ArrowRight /></Link></Button>
                        : <Link href={s.href} className={cn("inline-flex items-center gap-1 text-[12.5px] font-semibold underline-offset-4 hover:underline", s.done ? "text-ink/80" : "text-muted-foreground")}>{s.done ? "Done. Do it again" : s.cta} <ArrowRight className="size-3.5" /></Link>}
                    </div>
                  </motion.li>
                );
              })}
            </ol>
          </div>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}
