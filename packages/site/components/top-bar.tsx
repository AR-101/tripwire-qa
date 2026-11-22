"use client";
import * as React from "react";
import { SmearToggle } from "@/components/motion/smear-toggle";
import { buttonVariants } from "@/components/ui/button";
import { LINKS } from "./site";

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect x="9" y="14" width="6" height="34" rx="3" fill="currentColor" opacity=".85" />
      <rect x="49" y="14" width="6" height="34" rx="3" fill="currentColor" opacity=".85" />
      <path d="M12 27 H27 l5 6 l5 -6 H52" fill="none" stroke="#FF9F1C" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="27" r="3.2" fill="#FF9F1C" /><circle cx="52" cy="27" r="3.2" fill="#FF9F1C" />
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
    try { localStorage.setItem("tw-theme", v ? "light" : "dark"); } catch { /* private mode */ }
  };
  return [light, set] as const;
}

const NAV = [["How it works", "#how"], ["Proof", "#proof"], ["Safety", "#safety"], ["Cost", "#cost"], ["Quick start", "#start"]] as const;

export function TopBar() {
  const [light, setLight] = useTheme();
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-3 px-4 sm:px-6">
        <a href="#top" className="flex items-center gap-2 font-display text-[16px] font-semibold tracking-tight">
          <Mark className="size-7" /> Tripwire QA
        </a>
        <nav aria-label="Sections" className="ml-6 hidden items-center gap-5 text-[13.5px] text-muted-foreground lg:flex">
          {NAV.map(([label, href]) => <a key={href} href={href} className="transition-colors hover:text-foreground">{label}</a>)}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <SmearToggle checked={light} onChange={setLight} label={<span className="hidden text-[12.5px] text-muted-foreground sm:inline">Light</span>} />
          <a href={LINKS.repo} className={buttonVariants({ size: "sm" })}>Get the source</a>
        </div>
      </div>
    </header>
  );
}
