import { Badge } from "./primitives";
import type { RunStatus } from "@/lib/types";

const VERDICT: Record<string, "pass" | "review" | "fail" | "notrun"> = {
  Ready: "pass", PASS: "pass", "Ready with risks": "review", WARN: "review", "Not ready": "fail", FAIL: "fail", Incomplete: "notrun", INCOMPLETE: "notrun",
};

export function VerdictBadge({ verdict }: { verdict?: string | null }) {
  if (!verdict) return <Badge tone="notrun">No verdict</Badge>;
  return <Badge tone={VERDICT[verdict] ?? "notrun"}>{verdict}</Badge>;
}

const SEV: Record<string, "critical" | "high" | "medium" | "low"> = { Critical: "critical", High: "high", Medium: "medium", Low: "low" };
export function SeverityBadge({ severity }: { severity?: string | null }) {
  if (!severity) return null;
  return <Badge tone={SEV[severity] ?? "neutral"}>{severity}</Badge>;
}

export function StatusPill({ status }: { status: RunStatus | string }) {
  const map: Record<string, { tone: "amber" | "pass" | "notrun" | "fail" | "review"; label: string }> = {
    running: { tone: "amber", label: "Running" },
    finished: { tone: "pass", label: "Finished" },
    stopped: { tone: "notrun", label: "Stopped" },
    interrupted: { tone: "fail", label: "Interrupted" },
    idle: { tone: "notrun", label: "Idle" },
    failed: { tone: "fail", label: "Failed" },
  };
  const s = map[status] ?? { tone: "notrun" as const, label: status };
  return (
    <Badge tone={s.tone}>
      {status === "running" ? <span className="relative flex size-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-70" /><span className="relative inline-flex size-1.5 rounded-full bg-current" /></span> : null}
      {s.label}
    </Badge>
  );
}

export function TypeBadge({ type }: { type: string }) {
  if (type === "bug") return <Badge tone="fail">Bug</Badge>;
  if (type === "needs_review") return <Badge tone="review">Needs review</Badge>;
  return <Badge tone="signal">Observation</Badge>;
}

export function ModeBadge({ mode }: { mode: string }) {
  return <Badge tone="neutral">{mode === "app" ? "App mode" : "Claude Code"}</Badge>;
}
