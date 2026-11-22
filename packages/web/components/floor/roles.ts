// Who sits where on the QA Floor, what colour each role wears, and what the status
// bubble says. Role colours are only ever used for the agents' bodies; status colours
// (pass, fail, review...) stay reserved for status, so the two never get confused.
import type { Activity } from "@/lib/run-state";

export type Room = "command" | "recon" | "bay" | "review";

export interface Role { label: string; short: string; color: string; room: Room }

const ROLES: Record<string, Role> = {
  lead: { label: "Lead", short: "Lead", color: "#FF9F1C", room: "command" },
  recon: { label: "Recon", short: "Recon", color: "#38BDF8", room: "recon" },
  "change-impact": { label: "Change impact", short: "Impact", color: "#22D3EE", room: "recon" },
  functional: { label: "Functional", short: "Functional", color: "#8B5CF6", room: "bay" },
  "end-to-end": { label: "End to end", short: "E2E", color: "#6366F1", room: "bay" },
  exploratory: { label: "Exploratory", short: "Explorer", color: "#EC4899", room: "bay" },
  "cross-browser": { label: "Cross browser", short: "Browsers", color: "#14B8A6", room: "bay" },
  payments: { label: "Payments", short: "Payments", color: "#D946EF", room: "bay" },
  forms: { label: "Forms", short: "Forms", color: "#3B82F6", room: "bay" },
  api: { label: "API", short: "API", color: "#06B6D4", room: "bay" },
  smoke: { label: "Smoke", short: "Smoke", color: "#7C93C3", room: "bay" },
  performance: { label: "Performance", short: "Perf", color: "#A5A6FF", room: "bay" },
  "security-hygiene": { label: "Security hygiene", short: "Security", color: "#9D4EDD", room: "bay" },
  "usability-accessibility": { label: "Usability and accessibility", short: "A11y", color: "#0EA5E9", room: "bay" },
  regression: { label: "Regression", short: "Regression", color: "#C4B5FD", room: "bay" },
  reviewer: { label: "Reviewer", short: "Reviewer", color: "#CBD5E1", room: "review" },
  skeptic: { label: "Skeptic", short: "Skeptic", color: "#F87171", room: "review" },
  "crowd-user": { label: "Crowd user", short: "User", color: "#34D399", room: "bay" },
  report: { label: "Reporter", short: "Reporter", color: "#FFD27A", room: "review" },
};
const CUSTOM = ["#F472B6", "#818CF8", "#2DD4BF", "#FBBF24", "#A78BFA", "#67E8F9"];

/** The vivid card colour a role wears on the Live run cards (a CSS variable, so it follows
 *  the theme). Several roles share a colour; the card always carries the name too. */
const VIVID: Record<string, string> = {
  lead: "yellow", recon: "blue", "change-impact": "blue", functional: "violet", "end-to-end": "mint", exploratory: "pink",
  "cross-browser": "lime", payments: "orange", forms: "blue", api: "mint", smoke: "orange", performance: "lime",
  "security-hygiene": "violet", "usability-accessibility": "pink", regression: "violet", reviewer: "lime", skeptic: "orange",
  "crowd-user": "mint", report: "yellow",
};
const VIVID_ORDER = ["violet", "pink", "mint", "blue", "orange", "lime", "yellow"];
export function vividOf(type: string): string {
  let name = VIVID[type];
  if (!name) {
    let h = 0;
    for (const c of type) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    name = VIVID_ORDER[h % VIVID_ORDER.length];
  }
  return `var(--v-${name})`;
}

export function roleOf(type: string): Role {
  const known = ROLES[type];
  if (known) return known;
  let h = 0;
  for (const c of type) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const label = type.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  return { label, short: label.split(" ")[0].slice(0, 10), color: CUSTOM[h % CUSTOM.length], room: "bay" };
}

/** "payments-2" -> "Payments 2", "lead" -> "Lead". */
export function deskName(id: string, type: string) {
  const n = /-(\d+)$/.exec(id)?.[1];
  return `${roleOf(type).short}${n ? ` ${n}` : ""}`;
}

export const ACTIVITY: Record<Activity, { color: string; label: string; busy: boolean }> = {
  queued: { color: "var(--not-run)", label: "queued", busy: false },
  thinking: { color: "var(--violet)", label: "thinking", busy: true },
  testing: { color: "var(--signal)", label: "testing", busy: true },
  waiting: { color: "var(--not-run)", label: "waiting", busy: false },
  filing: { color: "var(--primary)", label: "filing a finding", busy: true },
  reviewing: { color: "var(--amber-200)", label: "reviewing", busy: true },
  blocked: { color: "var(--fail)", label: "hit a snag", busy: true },
  done: { color: "var(--pass)", label: "done", busy: false },
  failed: { color: "var(--fail)", label: "failed", busy: false },
  stopped: { color: "var(--not-run)", label: "stopped", busy: false },
  idle: { color: "var(--not-run)", label: "idle", busy: false },
};

const VERBS: [RegExp, string][] = [
  [/^browser\.(open|goto|back|reload)/, "browsing"],
  [/^browser\.click/, "clicking"],
  [/^browser\.(fill|type|press|select|upload)/, "typing"],
  [/^browser\.screenshot/, "snap!"],
  [/^browser\.(context|newContext|viewport)/, "new browser"],
  [/^browser\./, "testing"],
  [/^api\./, "calling the API"],
  [/^crawl\./, "crawling"],
  [/^a11y\./, "a11y scan"],
  [/^layout\./, "layout check"],
  [/^perf\./, "timing pages"],
  [/^findings\.post/, "filing"],
  [/^findings\.review/, "reviewing"],
  [/^findings\./, "reading the board"],
  [/^evidence\./, "attaching proof"],
  [/^agent\.spawn/, "assigning"],
  [/^agent\.wait/, "waiting"],
  [/^agent\.(message|stop)/, "messaging"],
  [/^plan\./, "planning"],
  [/^coverage\./, "coverage"],
  [/^run\.compile/, "compiling"],
  [/^test\.saveCase/, "saving a case"],
  [/^board\./, "reading the board"],
];

/** Short text for the bubble over an agent's head. */
export function bubbleText(activity: Activity, pending?: string[]) {
  if (pending?.length && (activity === "testing" || activity === "filing" || activity === "reviewing" || activity === "thinking")) {
    for (const [re, verb] of VERBS) if (re.test(pending[0])) return verb;
  }
  return ACTIVITY[activity].label;
}
