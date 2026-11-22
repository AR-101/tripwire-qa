"use client";
// Squash-and-overshoot button. Press squashes it, release springs it past its size and back.
// `burst` adds an impact burst at the click point; `confirm` makes the first press arm it
// (it shakes and asks again) so a destructive action needs two deliberate presses.
import * as React from "react";
import { motion, useAnimationControls, type HTMLMotionProps } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";
import { buttonVariants, type ButtonProps } from "@/components/ui/button";
import { ImpactBurst } from "./impact-burst";

type Props = Omit<HTMLMotionProps<"button">, "children"> & Pick<ButtonProps, "variant" | "size"> & {
  burst?: boolean;
  burstColor?: string;
  confirm?: React.ReactNode;
  children?: React.ReactNode;
};

export const SpringButton = React.forwardRef<HTMLButtonElement, Props>(function SpringButton(
  { className, variant, size, burst, burstColor, confirm, onClick, children, ...props }, ref,
) {
  const reduce = useReducedMotion();
  const controls = useAnimationControls();
  const [bursts, setBursts] = React.useState<{ id: number; x: number; y: number }[]>([]);
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3200);
    return () => clearTimeout(t);
  }, [armed]);

  const handle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (confirm && !armed) {
      setArmed(true);
      if (!reduce) void controls.start({ x: [0, -5, 5, -3, 3, 0], transition: { duration: 0.36 } });
      return;
    }
    setArmed(false);
    if (burst && !reduce) {
      const r = e.currentTarget.getBoundingClientRect();
      setBursts((b) => [...b, { id: Date.now() + Math.random(), x: e.clientX - r.left || r.width / 2, y: e.clientY - r.top || r.height / 2 }]);
    }
    onClick?.(e);
  };

  return (
    <motion.button
      ref={ref}
      animate={controls}
      whileHover={reduce ? undefined : { y: -1.5 }}
      whileTap={reduce ? undefined : { scaleX: 1.08, scaleY: 0.88, y: 1 }}
      transition={{ type: "spring", stiffness: 650, damping: 13, mass: 0.55 }}
      className={cn(buttonVariants({ variant: armed ? "destructive" : variant, size }), "relative overflow-visible", className)}
      onClick={handle}
      {...props}
    >
      {armed ? confirm : children}
      {bursts.map((b) => (
        <ImpactBurst key={b.id} x={b.x} y={b.y} size={30} color={burstColor} onDone={() => setBursts((all) => all.filter((x) => x.id !== b.id))} />
      ))}
    </motion.button>
  );
});
