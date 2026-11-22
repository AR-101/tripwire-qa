"use client";
// Replay controls for a finished run: play, pause, speed and a scrubber. Ticks on the track
// mark when agents joined (cyan) and when bugs were confirmed (red), so you can jump
// straight to the moments that matter.
import * as React from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { isAuthority } from "@tripwire/core/board-merge";
import type { TimelineItem } from "@/lib/run-state";
import type { ReplayClock } from "@/lib/use-run";
import { cn, duration } from "@/lib/utils";
import { SpringTabs } from "@/components/motion/spring-tabs";
import { Tip } from "@/components/ui/overlay";

const SPEEDS = [1, 5, 10, 30, 60];

export function ReplayBar({ clock, items, startMs, play, pause, seek, setSpeed, className }: {
  clock: ReplayClock; items: TimelineItem[]; startMs: number;
  play: () => void; pause: () => void; seek: (t: number, animate?: boolean) => void; setSpeed: (s: number) => void; className?: string;
}) {
  const ticks = React.useMemo(() => {
    const out: { t: number; kind: "spawn" | "bug" | "end"; label: string }[] = [];
    const bugs = new Set<string>();
    for (const it of items) {
      const t = it.t - startMs;
      if (it.ev?.type === "agent.spawn") out.push({ t, kind: "spawn", label: `${it.ev.agentId} joined` });
      else if (it.ev?.type === "run.finished") out.push({ t, kind: "end", label: `Verdict: ${String(it.ev.verdict)}` });
      else if (it.board && it.board.type === "bug" && !it.board.duplicateOf && isAuthority(it.board.agent) && !bugs.has(it.board.id)) {
        bugs.add(it.board.id);
        out.push({ t, kind: "bug", label: `${it.board.id} confirmed${it.board.severity ? ` (${it.board.severity})` : ""}` });
      }
    }
    return out;
  }, [items, startMs]);
  const d = clock.duration || 1;
  const atEnd = clock.t >= clock.duration;

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.code === "Space") { e.preventDefault(); if (clock.playing) pause(); else play(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clock.playing, play, pause]);

  return (
    <div className={cn("flex items-center gap-3 rounded-[14px] border border-border bg-card/80 px-3 py-2 backdrop-blur", className)}>
      <Tip content={clock.playing ? "Pause (space)" : atEnd ? "Replay from the start (space)" : "Play (space)"}>
        <button type="button" onClick={clock.playing ? pause : play} aria-label={clock.playing ? "Pause replay" : "Play replay"}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_18px_-8px_rgba(255,159,28,.9)] transition-transform hover:scale-105 active:scale-95">
          {clock.playing ? <Pause className="size-4 fill-current" /> : atEnd ? <RotateCcw className="size-4" /> : <Play className="size-4 translate-x-px fill-current" />}
        </button>
      </Tip>
      <span className="w-[92px] shrink-0 text-center font-mono text-[12px] tabular text-muted-foreground">{duration(clock.t)} / {duration(clock.duration)}</span>
      <div className="relative h-8 min-w-0 flex-1">
        <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-border" />
        <div className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-primary" style={{ width: `${(clock.t / d) * 100}%` }} />
        {ticks.map((k, i) => (
          <button key={i} type="button" title={k.label} aria-label={`Jump to: ${k.label}`} onClick={() => seek(Math.max(0, k.t - 1500))}
            className={cn("absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform hover:scale-150",
              k.kind === "bug" ? "h-3.5 w-1.5 bg-fail" : k.kind === "end" ? "size-2.5 bg-pass" : "h-2 w-1 bg-signal/80")}
            style={{ left: `${(k.t / d) * 100}%` }} />
        ))}
        <input type="range" min={0} max={Math.round(clock.duration)} step={100} value={Math.round(clock.t)} aria-label="Replay position"
          onChange={(e) => seek(Number(e.target.value))}
          className="absolute inset-0 z-0 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:shadow-[0_0_0_4px_color-mix(in_oklab,var(--primary)_35%,transparent)] [&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground" />
      </div>
      <SpringTabs size="sm" className="shrink-0" value={String(clock.speed)} onChange={(v) => setSpeed(Number(v))} tabs={SPEEDS.map((s) => ({ id: String(s), label: `${s}x` }))} />
    </div>
  );
}
