"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig, motion } from "framer-motion";
import { DropdownMenu as Menu } from "radix-ui";
import { useReducedMotion } from "@/lib/reduced-motion";
import { BookOpenText, Check, ChevronDown, FolderKanban, GitPullRequest, History, Moon, Play, Repeat2, Settings2, ShieldCheck, Sun } from "lucide-react";
import { cn, runTitle } from "@/lib/utils";
import { useApi } from "@/lib/api";
import { Toaster } from "@/components/motion/toast";
import { Tip, TooltipProvider } from "@/components/ui/overlay";

const NAV = [
  { href: "/", label: "Projects", icon: FolderKanban, match: (p: string) => p === "/" || p.startsWith("/projects") },
  { href: "/runs", label: "Runs", icon: History, match: (p: string) => p === "/runs" || (p.startsWith("/runs/") && !p.startsWith("/runs/new")) },
  { href: "/settings", label: "Settings", icon: Settings2, match: (p: string) => p.startsWith("/settings") },
];
// Used less often, so they wait under "More".
const MORE = [
  { href: "/pulls", label: "Pull requests", hint: "Test a branch before it merges", icon: GitPullRequest, match: (p: string) => p.startsWith("/pulls") },
  { href: "/regression", label: "Saved tests", hint: "Replay journeys that passed before", icon: Repeat2, match: (p: string) => p.startsWith("/regression") },
  { href: "/playbooks", label: "Playbooks", hint: "What each agent knows", icon: BookOpenText, match: (p: string) => p.startsWith("/playbooks") },
];

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden>
      <rect width="64" height="64" rx="20" fill="#141415" />
      <rect x="9" y="22" width="6" height="24" rx="3" fill="#45454B" />
      <rect x="49" y="22" width="6" height="24" rx="3" fill="#45454B" />
      <path d="M15 27 L27 27 L32 37 L37 27 L49 27" stroke="#FFC234" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="27" r="3.2" fill="#FFC234" />
      <circle cx="52" cy="27" r="3.2" fill="#FFC234" />
      <path d="M32 42 l2.6 4.4 l-2.6 4.4 l-2.6 -4.4 z" fill="#FFE08A" />
    </svg>
  );
}

function useTheme() {
  const [light, setLight] = React.useState(false);
  React.useEffect(() => { setLight(document.documentElement.dataset.theme === "light"); }, []);
  const set = (v: boolean) => {
    setLight(v);
    document.documentElement.dataset.theme = v ? "light" : "dark";
    try { localStorage.setItem("tw-theme", v ? "light" : "dark"); } catch {}
  };
  return [light, set] as const;
}

/** The four steps every run goes through, and which one this page is. Pages outside a run
 *  (playbooks, settings and so on) show no strip. */
const JOURNEY = ["Pick a project", "Set up the run", "Watch the team", "Read the proof"];
function journeyStep(path: string): { step: number; runId?: string } | null {
  if (path === "/" || path.startsWith("/projects")) return { step: 0 };
  if (path === "/runs/new") return { step: 1 };
  const m = /^\/runs\/([^/]+)(\/.*)?$/.exec(path);
  if (m) return { step: m[2] ? 3 : 2, runId: m[1] };
  return null;
}

function JourneyStrip({ path }: { path: string }) {
  const reduce = useReducedMotion();
  const at = journeyStep(path);
  if (!at) return null;
  const href = (i: number) => (i === 0 ? "/" : i === 1 ? "/runs/new" : at.runId ? (i === 2 ? `/runs/${at.runId}` : `/runs/${at.runId}/report`) : undefined);
  return (
    <nav aria-label="Where you are" className="mx-auto flex max-w-[1600px] items-center gap-2 px-8 pb-3 pt-0.5">
      {JOURNEY.map((label, i) => {
        const done = i < at.step;
        const on = i === at.step;
        const to = href(i);
        const inner = (
          <>
            <span className={cn("relative grid size-[22px] shrink-0 place-items-center rounded-full text-[11px] font-bold transition-colors duration-300",
              on ? "bg-primary text-primary-foreground" : done ? "bg-pass text-ink" : "bg-secondary text-muted-foreground")}>
              {on && !reduce ? <motion.span layoutId="journey-halo" className="absolute -inset-1 rounded-full border-2 border-primary/50" transition={{ type: "spring", stiffness: 300, damping: 18 }} /> : null}
              {done ? <Check className="size-3" strokeWidth={3.5} /> : i + 1}
            </span>
            <span className={cn("hidden whitespace-nowrap text-[12.5px] font-medium transition-colors md:inline", on ? "text-foreground" : "text-muted-foreground")}>{label}</span>
          </>
        );
        return (
          <React.Fragment key={label}>
            {to && !on ? <Link href={to} className="flex items-center gap-2 rounded-full outline-offset-4 hover:[&>span:last-child]:text-foreground">{inner}</Link>
              : <span className="flex items-center gap-2" aria-current={on ? "step" : undefined}>{inner}</span>}
            {i < JOURNEY.length - 1 ? (
              <span aria-hidden className="relative h-[3px] min-w-6 flex-1 overflow-hidden rounded-full"
                style={{ backgroundImage: "repeating-linear-gradient(90deg, var(--input) 0 10px, transparent 10px 16px)" }}>
                <motion.span className="absolute inset-y-0 left-0 rounded-full"
                  style={{ backgroundImage: "repeating-linear-gradient(90deg, var(--pass) 0 10px, transparent 10px 16px)" }}
                  initial={false} animate={{ width: done ? "100%" : "0%" }} transition={reduce ? { duration: 0 } : { duration: 0.7, ease: [0.16, 1, 0.3, 1] }} />
              </span>
            ) : null}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? "/";
  const reduce = useReducedMotion();
  const [light, setLight] = useTheme();
  const { data: active } = useApi<{ id: string }[]>("/api/runs/active", { refreshMs: 4000 });
  const live = active?.[0];
  return (
    // reducedMotion="user": Framer itself skips transform and layout animations for people who ask
    // for less motion, which also covers the first frame before useReducedMotion catches up.
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <Toaster>
          <div className="flex min-h-screen flex-col">
            <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-xl">
              <div className="mx-auto flex h-[68px] max-w-[1600px] items-center gap-4 px-8">
                <Link href="/" className="group flex shrink-0 items-center gap-2.5" aria-label="Tripwire QA: projects">
                  <Logo className="size-10 shrink-0 transition-transform duration-500 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:-rotate-[10deg] group-hover:scale-110" />
                  <span className="hidden font-display text-[17px] font-semibold tracking-tight min-[1340px]:inline">Tripwire QA</span>
                </Link>

                <nav aria-label="Main" className="isolate mx-auto flex items-center gap-0.5 rounded-full border border-border bg-card p-1">
                  {NAV.map((n) => {
                    const on = n.match(path);
                    return (
                      <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined}
                        className={cn("group relative flex h-10 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-semibold outline-offset-2 transition-colors duration-200",
                          on ? "text-pill-foreground" : "text-muted-foreground hover:text-foreground")}>
                        {on ? <motion.span layoutId="nav-on" className="absolute inset-0 -z-10 rounded-full bg-pill shadow-[0_8px_22px_-10px_rgba(0,0,0,.7)]" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 22, mass: 0.9 }} /> : null}
                        <n.icon className={cn("size-[17px] shrink-0 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]", !on && "group-hover:-translate-y-0.5 group-hover:scale-110")} />
                        <span>{n.label}</span>
                      </Link>
                    );
                  })}
                  {(() => {
                    const cur = MORE.find((m) => m.match(path));
                    return (
                      <Menu.Root>
                        <Menu.Trigger className={cn("group relative flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold outline-offset-2 transition-colors duration-200", cur ? "text-pill-foreground" : "text-muted-foreground hover:text-foreground")}>
                          {cur ? <motion.span layoutId="nav-on" className="absolute inset-0 -z-10 rounded-full bg-pill shadow-[0_8px_22px_-10px_rgba(0,0,0,.7)]" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 22, mass: 0.9 }} /> : null}
                          {cur ? <cur.icon className="size-[17px] shrink-0" /> : null}
                          {cur ? cur.label : "More"}
                          <ChevronDown className="size-3.5 transition-transform duration-300 group-data-[state=open]:rotate-180" />
                        </Menu.Trigger>
                        <Menu.Portal>
                          <Menu.Content align="end" sideOffset={10} className="z-50 w-[280px] rounded-[20px] border border-border bg-popover p-1.5 shadow-2xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:slide-in-from-top-2">
                            {MORE.map((m) => (
                              <Menu.Item key={m.href} asChild>
                                <Link href={m.href} className="flex items-center gap-3 rounded-[14px] px-3 py-2.5 outline-none transition-colors data-[highlighted]:bg-accent">
                                  <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-secondary"><m.icon className="size-[17px]" /></span>
                                  <span className="min-w-0"><span className="block text-[13.5px] font-semibold">{m.label}</span><span className="block text-[12px] text-muted-foreground">{m.hint}</span></span>
                                </Link>
                              </Menu.Item>
                            ))}
                          </Menu.Content>
                        </Menu.Portal>
                      </Menu.Root>
                    );
                  })()}
                </nav>

                <div className="flex shrink-0 items-center gap-2">
                  {live ? (
                    <Link href={`/runs/${live.id}`} className="flex h-10 items-center gap-2 rounded-full border border-primary/45 bg-primary/12 pl-3 pr-3.5 text-[13px] font-semibold text-accent-text transition-transform hover:-translate-y-px">
                      <span className="relative flex size-2.5 shrink-0">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-70" />
                        <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
                      </span>
                      <span className="hidden xl:inline">Run in progress</span>
                      <span className="sr-only">{runTitle(live.id)}</span>
                    </Link>
                  ) : (
                    <Tip content="Runs, screenshots and reports stay on this computer (127.0.0.1)">
                      <span className="hidden h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-[13px] font-medium text-muted-foreground xl:flex">
                        <ShieldCheck className="size-4 text-pass" /> Local only
                      </span>
                    </Tip>
                  )}
                  <Tip content={light ? "Switch to the dark theme" : "Switch to the light theme"}>
                    <button type="button" onClick={() => setLight(!light)} aria-label={light ? "Switch to the dark theme" : "Switch to the light theme"}
                      className="grid size-10 place-items-center overflow-hidden rounded-full border border-border bg-card text-muted-foreground transition-[color,transform] hover:-translate-y-px hover:text-foreground">
                      <motion.span key={light ? "moon" : "sun"} initial={reduce ? false : { rotate: -120, scale: 0.3, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 16 }} className="grid place-items-center">
                        {light ? <Moon className="size-4" /> : <Sun className="size-4" />}
                      </motion.span>
                    </button>
                  </Tip>
                  <Link href="/runs/new"
                    className="group flex h-10 items-center gap-2 rounded-full bg-pill pl-4 pr-5 text-[13.5px] font-semibold text-pill-foreground transition-transform duration-200 hover:-translate-y-px active:translate-y-px active:scale-[.97]">
                    <Play className="size-4 fill-current transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:scale-125" />
                    New run
                  </Link>
                </div>
              </div>
              <JourneyStrip path={path} />
            </header>
            <main className="min-w-0 flex-1">{children}</main>
          </div>
        </Toaster>
      </TooltipProvider>
    </MotionConfig>
  );
}

export function PageHeader({ title, description, actions, back }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode }) {
  return (
    <header className="mb-7">
      {back ? <div className="mb-2 text-[13px] text-muted-foreground">{back}</div> : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-[34px] font-semibold leading-[1.1] tracking-tight">{title}</h1>
          {description ? <p className="mt-2 max-w-3xl text-[15px] text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

export function Page({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return <div className={cn("tw-rise mx-auto px-8 py-8", wide ? "max-w-[1600px]" : "max-w-[1240px]")}>{children}</div>;
}
