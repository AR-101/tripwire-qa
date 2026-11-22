"use client";
// The hero: the dashboard's own QA Floor, replaying a real Tripwire run in a loop.
// The server renders the run's final state as a still poster. The loop starts once the floor is on
// screen, pauses when it is not, and never starts for visitors who asked for reduced motion.
import * as React from "react";
import { QAFloor } from "@/components/floor/qa-floor";
import { mergeTimeline, RunModel, type TimelineItem } from "@/lib/run-state";
import { useReducedMotion } from "@/lib/reduced-motion";
import type { BoardEntry, TeamEvent } from "@/lib/types";
import replay from "../replay/courtside.json";

const ITEMS: TimelineItem[] = mergeTimeline(replay.events as TeamEvent[], replay.board as BoardEntry[]);
const START = ITEMS[0]?.t ?? 0;
const DURATION = Math.max(0, (ITEMS.at(-1)?.t ?? START) - START);
const SPEED = 8;          // run seconds per real second
const HOLD_MS = 5000;     // rest on the verdict before the next lap
// The page joins the run just before the testing bay fills up, so there is something to watch at once.
// "Replay a real run" starts from the very beginning instead.
const spawns = ITEMS.filter((it) => it.ev?.type === "agent.spawn");
const JOIN = Math.max(0, (spawns[Math.min(3, spawns.length - 1)]?.t ?? START) - START - 1500);

function finished() {
  const m = new RunModel();
  for (const it of ITEMS) { if (it.ev) m.apply(it.ev); else if (it.board) m.applyBoard(it.board); }
  return m;
}

/** `lap` restarts the replay from the top when it changes; `force` plays even for reduced-motion visitors who pressed Replay themselves. */
export function HeroFloor({ className, lap = 0, force = false }: { className?: string; lap?: number; force?: boolean }) {
  const reduce = useReducedMotion();
  const box = React.useRef<HTMLDivElement>(null);
  const model = React.useRef<RunModel>(null as unknown as RunModel);
  if (!model.current) model.current = finished();
  const [version, setVersion] = React.useState(0);
  const [onScreen, setOnScreen] = React.useState(false);
  const [state, setState] = React.useState<"poster" | "playing">("poster");

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  React.useEffect(() => {
    if ((reduce && !force) || !onScreen) return;
    let raf = 0, cursor = 0, t = 0, last = performance.now(), rest = 0, alive = true;
    const restart = () => {
      const m = new RunModel();
      cursor = 0; rest = 0; t = force ? 0 : JOIN;
      // Everything before the join point is applied quietly, with no animations.
      while (cursor < ITEMS.length && ITEMS[cursor].t - START <= t) { const it = ITEMS[cursor++]; if (it.ev) m.apply(it.ev); else if (it.board) m.applyBoard(it.board); }
      m.live = true;
      model.current = m;
      setVersion((v) => v + 1);
    };
    restart();
    setState("playing");
    const step = (now: number) => {
      if (!alive) return;
      const dt = Math.min(now - last, 100);
      last = now;
      if (!document.hidden) {
        if (t >= DURATION) { rest += dt; if (rest >= HOLD_MS) restart(); }
        else {
          t = Math.min(DURATION, t + dt * SPEED);
          let moved = false;
          while (cursor < ITEMS.length && ITEMS[cursor].t - START <= t) {
            const it = ITEMS[cursor++];
            if (it.ev) model.current.apply(it.ev); else if (it.board) model.current.applyBoard(it.board);
            moved = true;
          }
          if (moved) setVersion((v) => v + 1);
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [reduce, onScreen, lap, force]);

  return (
    <div ref={box} className={className} data-floor={state}>
      <div className="relative overflow-hidden rounded-[18px] border border-border shadow-2xl shadow-black/30" style={{ background: "var(--floor)" }}>
        <QAFloor model={model.current} version={version} runId="replay" className="h-auto w-full" />
      </div>
    </div>
  );
}
