"use client";
// One hook for the Live Run screen. A running run streams over SSE; a finished run loads
// its recorded timeline and can be replayed (play, pause, speed, scrub). Both feed RunModel.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { mergeTimeline, RunModel, type TimelineItem } from "./run-state";
import type { BoardEntry, RunSummary, TeamEvent } from "./types";

export type RunMode = "loading" | "live" | "replay" | "missing";

export interface ReplayClock { t: number; duration: number; playing: boolean; speed: number }

function useFrameBump() {
  const [version, setVersion] = useState(0);
  const queued = useRef(false);
  const bump = useCallback(() => {
    if (queued.current) return;
    queued.current = true;
    requestAnimationFrame(() => { queued.current = false; setVersion((v) => v + 1); });
  }, []);
  return [version, bump] as const;
}

export function useRun(id: string) {
  const model = useRef(new RunModel());
  const [version, bump] = useFrameBump();
  const [summary, setSummary] = useState<RunSummary | undefined>(undefined);
  const [mode, setMode] = useState<RunMode>("loading");
  const [error, setError] = useState<string | undefined>(undefined);
  const [connected, setConnected] = useState(false);

  // ----- replay state -----
  const items = useRef<TimelineItem[]>([]);
  const cursor = useRef(0);
  const start = useRef(0);
  const [clock, setClock] = useState<ReplayClock>({ t: 0, duration: 0, playing: false, speed: 10 });
  const clockRef = useRef(clock);
  clockRef.current = clock;

  const applyUntil = useCallback((t: number) => {
    const list = items.current;
    while (cursor.current < list.length && list[cursor.current].t - start.current <= t) {
      const it = list[cursor.current++];
      if (it.ev) model.current.apply(it.ev);
      else if (it.board) model.current.applyBoard(it.board);
    }
  }, []);

  // The clock's current time lives in a ref too, so playback frames and seeks never read a
  // stale render's value.
  const tNow = useRef(0);

  /** Jump to time t. Going back rebuilds the model from the start (quietly); going forward
   *  applies what was skipped, with animations only when `animate` is set. */
  const seek = useCallback((t: number, animate = false) => {
    const target = Math.max(0, Math.min(t, clockRef.current.duration));
    if (target < tNow.current) { model.current = new RunModel(); cursor.current = 0; animate = false; }
    model.current.live = animate;
    applyUntil(target);
    tNow.current = target;
    setClock((c) => ({ ...c, t: target }));
    bump();
  }, [applyUntil, bump]);

  // ----- load -----
  useEffect(() => {
    let es: EventSource | undefined;
    let closed = false;
    model.current = new RunModel();
    cursor.current = 0;
    (async () => {
      let s: RunSummary;
      try { s = await api<RunSummary>(`/api/runs/${id}/summary`); } catch (e) { setError((e as Error).message); setMode("missing"); return; }
      if (closed) return;
      setSummary(s);
      if (s.status === "running") {
        setMode("live");
        es = new EventSource(`/api/runs/${id}/stream`);
        es.onopen = () => setConnected(true);
        es.onerror = () => setConnected(false);
        es.addEventListener("events", (m) => { for (const e of JSON.parse((m as MessageEvent).data) as TeamEvent[]) model.current.apply(e); bump(); });
        es.addEventListener("board", (m) => { for (const b of JSON.parse((m as MessageEvent).data) as BoardEntry[]) model.current.applyBoard(b); bump(); });
        es.addEventListener("run", (m) => setSummary(JSON.parse((m as MessageEvent).data) as RunSummary));
        es.addEventListener("ready", () => { model.current.live = true; bump(); });
      } else {
        const tl = await api<{ events: TeamEvent[]; board: BoardEntry[] }>(`/api/runs/${id}/timeline`);
        if (closed) return;
        items.current = mergeTimeline(tl.events, tl.board);
        const first = items.current[0]?.t;
        start.current = first !== undefined && Number.isFinite(first) ? first : Date.parse(s.startedAt ?? "") || 0;
        const duration = Math.max(0, (items.current.at(-1)?.t ?? start.current) - start.current);
        model.current.live = false;
        applyUntil(duration);
        tNow.current = duration;
        setClock({ t: duration, duration, playing: false, speed: 10 });
        setMode("replay");
        bump();
      }
    })();
    return () => { closed = true; es?.close(); };
  }, [id, applyUntil, bump]);

  // A live run that finishes stays on screen; the stream closes once the final summary lands.
  useEffect(() => {
    if (mode === "live" && summary && summary.status !== "running") {
      const t = setTimeout(() => setConnected(false), 4000);
      return () => clearTimeout(t);
    }
  }, [mode, summary]);

  // ----- replay playback -----
  useEffect(() => {
    if (mode !== "replay" || !clock.playing) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      const c = clockRef.current;
      const t = Math.min(c.duration, tNow.current + dt * c.speed);
      tNow.current = t;
      model.current.live = true;
      applyUntil(t);
      setClock((x) => ({ ...x, t, playing: t < x.duration }));
      bump();
      if (t < c.duration) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [mode, clock.playing, applyUntil, bump]);

  const play = useCallback(() => {
    if (tNow.current >= clockRef.current.duration) seek(0);
    setClock((c) => ({ ...c, playing: true }));
  }, [seek]);
  const pause = useCallback(() => setClock((c) => ({ ...c, playing: false })), []);
  const setSpeed = useCallback((speed: number) => setClock((c) => ({ ...c, speed })), []);

  return {
    model: model.current, version, summary, mode, error, connected,
    replay: { clock, play, pause, seek, setSpeed, startMs: start.current, items: items.current },
    refreshSummary: async () => setSummary(await api<RunSummary>(`/api/runs/${id}/summary`)),
  };
}
