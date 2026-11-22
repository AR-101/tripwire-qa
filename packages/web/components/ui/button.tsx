import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold transition-[background-color,color,transform,box-shadow] duration-200 hover:-translate-y-px active:translate-y-px active:scale-[.97] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0 select-none",
  {
    variants: {
      variant: {
        default: "bg-pill text-pill-foreground hover:shadow-[0_10px_28px_-12px_color-mix(in_oklab,var(--pill)_70%,transparent)]",
        accent: "bg-primary text-primary-foreground hover:bg-amber-400 shadow-[0_8px_22px_-10px_rgba(255,194,52,.75)]",
        secondary: "bg-secondary text-secondary-foreground border border-border hover:bg-accent",
        outline: "border border-border bg-transparent hover:bg-accent",
        ghost: "hover:bg-accent text-foreground",
        destructive: "bg-fail text-white hover:brightness-110 shadow-[0_8px_22px_-10px_rgba(255,90,95,.8)]",
        danger: "border border-fail/50 text-fail hover:bg-fail/10",
        link: "text-accent-text underline-offset-4 hover:underline px-0",
      },
      size: {
        sm: "h-8 px-3.5 text-[13px]",
        md: "h-10 px-5",
        lg: "h-12 px-7 text-base",
        icon: "size-9",
      },
    },
    defaultVariants: { variant: "default", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild, ...props }, ref) => {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});
Button.displayName = "Button";
