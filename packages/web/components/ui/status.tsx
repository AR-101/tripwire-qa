import { Bug, ChevronDown, ChevronsUp, CircleCheck, CircleDashed, CircleX, Equal, Eye, Monitor, OctagonAlert, Square, StickyNote, Terminal, TriangleAlert } from "lucide-react";
import { Badge } from "./primitives";
import type { RunStatus } from "@/lib/types";

type Tone = "pass" | "review" | "fail" | "notrun";
const VERDICT: Record<string, Tone> = {
  Ready: "pass", PASS: "pass", "Ready with risks": "review", WARN: "review", "Not ready": "fail", FAIL: "fail", Incomplete: "notrun", INCOMPLETE: "notrun",
};
const TONE_ICON = { pass: CircleCheck, review: TriangleAlert, fail: CircleX, notrun: CircleDashed } as const;

export function VerdictBadge({ verdict }: { verdict?: string | null }) {
  if (!verdict) return <Badge tone="notrun"><CircleDashed /> No verdict</Badge>;
  const tone = VERDICT[verdict] ?? "notrun";
  const Icon = TONE_ICON[tone];
  return <Badge tone={tone}><Icon /> {verdict}</Badge>;
}

// Priority-style marks: the shape carries the level, so it never rests on colour alone.
const SEV = {
  Critical: { tone: "critical", icon: OctagonAlert },
  High: { tone: "high", icon: ChevronsUp },
  Medium: { tone: "medium", icon: Equal },
  Low: { tone: "low", icon: ChevronDown },
} as const;
export function SeverityBadge({ severity }: { severity?: string | null }) {
  if (!severity) return null;
  const s = SEV[severity as keyof typeof SEV];
  if (!s) return <Badge tone="neutral">{severity}</Badge>;
  return <Badge tone={s.tone}><s.icon strokeWidth={2.6} /> {severity}</Badge>;
}

export function StatusPill({ status }: { status: RunStatus | string }) {
  const map: Record<string, { tone: "amber" | "pass" | "notrun" | "fail" | "review"; label: string; icon?: typeof CircleCheck }> = {
    running: { tone: "amber", label: "Running" },
    finished: { tone: "pass", label: "Finished", icon: CircleCheck },
    stopped: { tone: "notrun", label: "Stopped", icon: Square },
    interrupted: { tone: "fail", label: "Interrupted", icon: CircleX },
    idle: { tone: "notrun", label: "Idle", icon: CircleDashed },
    failed: { tone: "fail", label: "Failed", icon: CircleX },
  };
  const s = map[status] ?? { tone: "notrun" as const, label: status };
  return (
    <Badge tone={s.tone}>
      {status === "running" ? <span className="relative flex size-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-70" /><span className="relative inline-flex size-1.5 rounded-full bg-current" /></span> : s.icon ? <s.icon /> : null}
      {s.label}
    </Badge>
  );
}

export function TypeBadge({ type }: { type: string }) {
  if (type === "bug") return <Badge tone="fail"><Bug /> Bug</Badge>;
  if (type === "needs_review") return <Badge tone="review"><Eye /> Needs review</Badge>;
  return <Badge tone="signal"><StickyNote /> Observation</Badge>;
}

export function ModeBadge({ mode }: { mode: string }) {
  return <Badge tone="neutral">{mode === "app" ? <><Monitor /> App mode</> : <><Terminal /> Claude Code</>}</Badge>;
}
