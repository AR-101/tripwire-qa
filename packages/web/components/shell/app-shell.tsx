"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { BookOpenText, FolderKanban, GitPullRequest, History, LayoutGrid, Moon, PanelLeftClose, PanelLeftOpen, Play, Repeat2, Settings2, Sparkles, Sun } from "lucide-react";
import { cn, runTitle } from "@/lib/utils";
import { useApi } from "@/lib/api";
import { SmearToggle } from "@/components/motion/smear-toggle";
import { Toaster } from "@/components/motion/toast";
import { Tip, TooltipProvider } from "@/components/ui/overlay";

const NAV = [
  { href: "/", label: "Projects", icon: FolderKanban, match: (p: string) => p === "/" || p.startsWith("/projects") },
  { href: "/runs", label: "Runs", icon: History, match: (p: string) => p === "/runs" || (p.startsWith("/runs/") && !p.startsWith("/runs/new")) },
  { href: "/pulls", label: "Pull requests", icon: GitPullRequest, match: (p: string) => p.startsWith("/pulls") },
  { href: "/regression", label: "Regression", icon: Repeat2, match: (p: string) => p.startsWith("/regression") },
  { href: "/playbooks", label: "Playbooks", icon: BookOpenText, match: (p: string) => p.startsWith("/playbooks") },
  { href: "/settings", label: "Settings", icon: Settings2, match: (p: string) => p.startsWith("/settings") },
];

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#0E1116" />
      <rect x="9" y="22" width="6" height="24" rx="3" fill="#3A414D" />
      <rect x="49" y="22" width="6" height="24" rx="3" fill="#3A414D" />
      <path d="M15 27 L27 27 L32 37 L37 27 L49 27" stroke="#FF9F1C" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="27" r="3.2" fill="#FF9F1C" />
      <circle cx="52" cy="27" r="3.2" fill="#FF9F1C" />
      <path d="M32 42 l2.6 4.4 l-2.6 4.4 l-2.6 -4.4 z" fill="#FFD27A" />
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

/** The sidebar folds to an icon rail. With no saved choice, the Live Run floor opens with
 *  the rail (the floor wants the width) and every other page with the full sidebar. */
function useRail(path: string) {
  const floor = /^\/runs\/(?!new$)[^/]+$/.test(path);
  const [pref, setPref] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    try { const v = localStorage.getItem("tw-rail"); if (v === "1" || v === "0") setPref(v === "1"); } catch {}
  }, []);
  const rail = pref ?? floor;
  const toggle = () => {
    const v = !rail;
    setPref(v);
    try { localStorage.setItem("tw-rail", v ? "1" : "0"); } catch {}
  };
  return [rail, toggle] as const;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname() ?? "/";
  const reduce = useReducedMotion();
  const [light, setLight] = useTheme();
  const [rail, toggleRail] = useRail(path);
  const { data: active } = useApi<{ id: string }[]>("/api/runs/active", { refreshMs: 4000 });
  const live = active?.[0];
  const tip = (label: string) => (rail ? label : undefined);
  return (
    // reducedMotion="user": Framer itself skips transform and layout animations for people who ask
    // for less motion, which also covers the first frame before useReducedMotion catches up.
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <Toaster>
          <div className="flex min-h-screen">
            <aside data-rail={rail || undefined}
              className={cn("sticky top-0 flex h-screen shrink-0 flex-col border-r border-border bg-card/60 py-4 backdrop-blur transition-[width] duration-300 ease-out",
                rail ? "w-[68px] px-2.5" : "w-[232px] px-3")}>
              <Link href="/" className={cn("mb-5 flex items-center gap-2.5", rail ? "justify-center" : "px-2")} aria-label={rail ? "Tripwire QA: projects" : undefined}>
                <Logo className="size-9 shrink-0" />
                {!rail ? (
                  <div className="leading-tight">
                    <div className="font-display text-[15px] font-semibold">Tripwire QA</div>
                    <div className="text-[11px] text-muted-foreground">your AI QA team</div>
                  </div>
                ) : null}
              </Link>
              <Tip content={tip("New run")} side="right">
                <Link href="/runs/new" aria-label={rail ? "New run" : undefined}
                  className="group mb-4 flex h-10 items-center justify-center gap-2 rounded-[11px] bg-primary text-sm font-semibold text-primary-foreground shadow-[0_8px_24px_-10px_rgba(255,159,28,.8)] transition-transform hover:-translate-y-px active:translate-y-px">
                  <Play className="size-4 fill-current transition-transform group-hover:scale-110" />
                  {rail ? null : "New run"}
                </Link>
              </Tip>
              <nav className="flex flex-col gap-0.5">
                {NAV.map((n) => {
                  const on = n.match(path);
                  return (
                    <Tip key={n.href} content={tip(n.label)} side="right">
                      <Link href={n.href} aria-label={rail ? n.label : undefined} aria-current={on ? "page" : undefined}
                        className={cn("relative flex h-9 items-center gap-2.5 rounded-[10px] text-[13.5px] transition-colors", rail ? "justify-center" : "px-3",
                          on ? "text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}>
                        {on ? <motion.span layoutId="nav-on" className="absolute inset-0 -z-10 rounded-[10px] border border-border bg-accent" transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 36 }} /> : null}
                        {on ? <motion.span layoutId="nav-bar" className={cn("absolute top-2 bottom-2 w-[3px] rounded-r-full bg-primary", rail ? "-left-2.5" : "-left-3")} transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 30 }} /> : null}
                        <n.icon className="size-[17px] shrink-0" />
                        {rail ? null : n.label}
                      </Link>
                    </Tip>
                  );
                })}
              </nav>
              {live ? (
                <Tip content={tip(`Run in progress: ${runTitle(live.id)}`)} side="right">
                  <Link href={`/runs/${live.id}`} aria-label={rail ? "Run in progress" : undefined}
                    className={cn("mt-5 flex items-center gap-2.5 rounded-[12px] border border-amber-500/40 bg-amber-500/10 text-[12.5px]", rail ? "h-10 justify-center" : "px-3 py-2.5")}>
                    <span className="relative flex size-2.5 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-70" />
                      <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
                    </span>
                    {rail ? null : <span className="leading-tight"><span className="font-semibold text-accent-text">Run in progress</span><br /><span className="text-muted-foreground">{runTitle(live.id)}</span></span>}
                  </Link>
                </Tip>
              ) : null}
              <div className={cn("mt-auto flex flex-col gap-3", rail ? "items-center" : "px-2")}>
                <Tip content={tip("UI kit")} side="right">
                  <Link href="/kit" aria-label={rail ? "UI kit" : undefined} className={cn("flex items-center gap-2 text-[12.5px] transition-colors", path.startsWith("/kit") ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                    <Sparkles className="size-4" />
                    {rail ? null : "UI kit"}
                  </Link>
                </Tip>
                {rail ? (
                  <Tip content={light ? "Switch to the dark theme" : "Switch to the light theme"} side="right">
                    <button type="button" onClick={() => setLight(!light)} aria-label={light ? "Switch to the dark theme" : "Switch to the light theme"}
                      className="grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground">
                      {light ? <Moon className="size-4" /> : <Sun className="size-4" />}
                    </button>
                  </Tip>
                ) : (
                  <SmearToggle checked={light} onChange={setLight} label={<span className="text-[12.5px] text-muted-foreground">Light theme</span>} />
                )}
                <div className={cn("flex items-center justify-between gap-2", rail && "flex-col")}>
                  {rail ? null : <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/80"><LayoutGrid className="size-3.5" /> Local only · 127.0.0.1</div>}
                  <Tip content={rail ? "Expand the sidebar" : "Collapse to icons"} side="right">
                    <button type="button" onClick={toggleRail} aria-label={rail ? "Expand the sidebar" : "Collapse the sidebar"} aria-expanded={!rail}
                      className="grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground">
                      {rail ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
                    </button>
                  </Tip>
                </div>
              </div>
            </aside>
            <main className="min-w-0 flex-1">{children}</main>
          </div>
        </Toaster>
      </TooltipProvider>
    </MotionConfig>
  );
}

export function PageHeader({ title, description, actions, back }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode }) {
  return (
    <header className="mb-6">
      {back ? <div className="mb-2 text-[13px] text-muted-foreground">{back}</div> : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-[26px] font-semibold leading-tight">{title}</h1>
          {description ? <p className="mt-1 max-w-3xl text-[14px] text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      <div className="relative mt-5 h-px bg-border">
        <span className="absolute -top-[3px] left-0 size-[7px] rounded-full bg-primary" />
        <span className="absolute left-0 top-0 h-px w-28 bg-gradient-to-r from-primary to-transparent" />
      </div>
    </header>
  );
}

export function Page({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return <div className={cn("mx-auto px-8 py-7", wide ? "max-w-[1600px]" : "max-w-[1240px]")}>{children}</div>;
}
