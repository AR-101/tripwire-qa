import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// ---------- Card ----------
export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[22px] border border-border bg-card text-card-foreground", className)} {...p} />;
}
export function CardHeader({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-5 pb-3", className)} {...p} />;
}
export function CardTitle({ className, ...p }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("font-display text-[16px] font-semibold leading-tight", className)} {...p} />;
}
export function CardDescription({ className, ...p }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-[13px] text-muted-foreground", className)} {...p} />;
}
export function CardContent({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5 pt-0", className)} {...p} />;
}

// ---------- Badge ----------
export const badgeVariants = cva("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium leading-5 whitespace-nowrap", {
  variants: {
    tone: {
      neutral: "border-border bg-secondary text-muted-foreground",
      amber: "border-amber-500/40 bg-amber-500/12 text-accent-text",
      signal: "border-signal/40 bg-signal/10 text-signal",
      pass: "border-pass/40 bg-pass/10 text-pass",
      fail: "border-fail/40 bg-fail/10 text-fail",
      review: "border-review/40 bg-review/10 text-review",
      notrun: "border-not-run/40 bg-not-run/10 text-not-run",
      blocked: "border-blocked/40 bg-blocked/10 text-blocked",
      critical: "border-sev-critical/50 bg-sev-critical/15 text-sev-critical",
      high: "border-sev-high/50 bg-sev-high/12 text-sev-high",
      medium: "border-sev-medium/50 bg-sev-medium/12 text-sev-medium",
      low: "border-sev-low/50 bg-sev-low/15 text-sev-low",
    },
  },
  defaultVariants: { tone: "neutral" },
});
export function Badge({ className, tone, ...p }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...p} />;
}

// ---------- Form controls ----------
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn("h-10 w-full rounded-[14px] border border-input bg-background/60 px-3 text-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus:border-ring focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--ring)_25%,transparent)] disabled:opacity-50", className)} {...p} />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn("w-full rounded-[14px] border border-input bg-background/60 px-3 py-2 text-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus:border-ring focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--ring)_25%,transparent)]", className)} {...p} />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...p }, ref) => (
  <select ref={ref} className={cn("h-10 w-full appearance-none rounded-[14px] border border-input bg-background/60 bg-[length:14px] bg-[right_10px_center] bg-no-repeat px-3 pr-8 text-sm outline-none focus:border-ring", className)}
    style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%239A9AA1' stroke-width='2.5' stroke-linecap='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }} {...p}>
    {children}
  </select>
));
Select.displayName = "Select";

export function Label({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-[13px] font-medium text-foreground/90", className)} {...p} />;
}

export function Field({ label, hint, error, children, className }: { label: React.ReactNode; hint?: React.ReactNode; error?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label>{label}</Label>
      {children}
      {error ? <p className="text-[12px] text-fail">{error}</p> : hint ? <p className="text-[12px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Skeleton({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("tw-shimmer rounded-[14px] bg-muted", className)} {...p} />;
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md border border-border bg-secondary px-1.5 py-0.5 font-code text-[11px] text-muted-foreground">{children}</kbd>;
}

export function Empty({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 tw-rise rounded-[22px] border border-dashed border-input bg-card/40 px-6 py-14 text-center">
      {icon ? <div className="tw-float grid size-14 place-items-center rounded-[18px] bg-secondary text-foreground [&_svg]:size-6">{icon}</div> : null}
      <h3 className="font-display text-base font-semibold">{title}</h3>
      {children ? <div className="max-w-md text-sm text-muted-foreground">{children}</div> : null}
      {action}
    </div>
  );
}

// ---------- Checkbox ----------
export function Checkbox({ checked, onChange, label, description, disabled, className, id }: {
  checked: boolean; onChange: (v: boolean) => void; label: React.ReactNode; description?: React.ReactNode; disabled?: boolean; className?: string; id?: string;
}) {
  const auto = React.useId();
  const cid = id ?? auto;
  return (
    <div className={cn("flex items-start gap-2.5", disabled && "opacity-50", className)}>
      <input id={cid} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
        className="mt-[3px] size-4 shrink-0 cursor-pointer rounded accent-[var(--primary)] disabled:cursor-not-allowed" aria-describedby={description ? `${cid}-d` : undefined} />
      <div className="min-w-0">
        <label htmlFor={cid} className="cursor-pointer text-[13.5px] leading-snug text-foreground">{label}</label>
        {description ? <p id={`${cid}-d`} className="mt-0.5 text-[12.5px] text-muted-foreground">{description}</p> : null}
      </div>
    </div>
  );
}

// ---------- Callout ----------
const CALLOUT = {
  info: "border-signal/35 bg-signal/8",
  warn: "border-review/40 bg-review/10",
  error: "border-fail/40 bg-fail/10",
  success: "border-pass/40 bg-pass/10",
} as const;
export function Callout({ tone = "info", title, icon, children, className, action }: {
  tone?: keyof typeof CALLOUT; title?: React.ReactNode; icon?: React.ReactNode; children?: React.ReactNode; className?: string; action?: React.ReactNode;
}) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={cn("flex items-start gap-3 rounded-[22px] border px-4 py-3 text-[13px]", CALLOUT[tone], className)}>
      {icon ? <div className={cn("mt-0.5 shrink-0 [&_svg]:size-4", tone === "error" ? "text-fail" : tone === "warn" ? "text-review" : tone === "success" ? "text-pass" : "text-signal")}>{icon}</div> : null}
      <div className="min-w-0 flex-1">
        {title ? <div className="font-semibold text-foreground">{title}</div> : null}
        {children ? <div className={cn("text-foreground/85", title && "mt-0.5")}>{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

// ---------- Section heading inside a card ----------
export function SubHead({ children, right, className }: { children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-2 flex items-center justify-between gap-3", className)}>
      <h3 className="text-[13px] font-semibold text-foreground">{children}</h3>
      {right ? <div className="text-[12px] text-muted-foreground">{right}</div> : null}
    </div>
  );
}
