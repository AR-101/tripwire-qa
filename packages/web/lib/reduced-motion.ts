"use client";
// Hydration-safe "prefers reduced motion". Framer Motion's own hook answers null on the server
// and true on a reduced-motion client at first render, so any branch on it renders different HTML
// and React throws a hydration error. Here the server snapshot is false, React hydrates with
// that, then re-renders straight away with the real preference and follows later changes.
import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
