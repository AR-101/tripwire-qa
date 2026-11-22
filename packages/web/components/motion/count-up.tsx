"use client";
// A number that springs to its new value instead of jumping.
import * as React from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

export function CountUp({ value, format = (n) => Math.round(n).toLocaleString(), from = 0, className }: { value: number; format?: (n: number) => string; from?: number; className?: string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : from);
  React.useEffect(() => {
    if (reduce) { mv.set(value); return; }
    const c = animate(mv, value, { type: "spring", stiffness: 110, damping: 22 });
    return () => c.stop();
  }, [value, reduce, mv]);
  const text = useTransform(mv, (v) => format(v));
  return <motion.span className={cn("tabular", className)}>{text}</motion.span>;
}
