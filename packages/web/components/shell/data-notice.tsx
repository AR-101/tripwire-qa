"use client";
// The data notice (spec 8): page content the agents read goes to the AI provider chosen for
// the run; everything else stays on this computer. Shown on Projects and when a project is
// added, with the local-model option for sensitive targets.
import * as React from "react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

const POINTS = [
  { title: "Your runs live here", body: "Projects, runs, screenshots, videos and reports stay on this computer, in tripwire-runs/ and .tripwire/ next to your code." },
  { title: "Agents describe pages to a model", body: "While they test, the page content agents read (text, screenshots, network replies) goes to the AI provider you pick for that run. That is how they understand what they see." },
  { title: "Nothing else leaves", body: "The only outside traffic is the site under test and that one provider. No analytics, no accounts, no cloud copy." },
  { title: "Sensitive site? Stay local", body: "Turn on Free mode for the run and every agent uses Ollama on this machine. Slower, but nothing goes anywhere." },
];

export function DataNotice({ compact, className }: { compact?: boolean; className?: string }) {
  const [open, setOpen] = React.useState(!compact);
  const id = React.useId();
  return (
    <section aria-labelledby={`${id}-t`} className={cn("rounded-[22px] border border-border bg-card", className)}>
      <div className="flex items-start gap-3 p-4">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-pass/12 text-pass"><ShieldCheck className="size-[18px]" /></div>
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-t`} className="font-display text-[14.5px] font-semibold">Where your data goes</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">Everything stays on this computer, except what agents send to the AI provider you choose.</p>
        </div>
        {compact ? (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={`${id}-b`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            {open ? "Less" : "The details"} <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </button>
        ) : null}
      </div>
      {open ? (
        <ul id={`${id}-b`} className="grid gap-3 border-t border-border p-4 sm:grid-cols-2">
          {POINTS.map((p) => (
            <li key={p.title} className="flex gap-2.5">
              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
              <div>
                <div className="text-[13px] font-semibold">{p.title}</div>
                <p className="text-[12.5px] leading-relaxed text-muted-foreground">{p.body}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
