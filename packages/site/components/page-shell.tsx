"use client";
import { MotionConfig } from "framer-motion";

/** reducedMotion="user": visitors who asked for less motion get every beat's final frame, no movement. */
export function PageShell({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
