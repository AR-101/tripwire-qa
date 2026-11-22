// Which cards found what: counted in code from the agents' files and the board, for the report.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boardState } from "../board.ts";

export interface CardRow { name: string; agents: number; bugs: number; findings: number }
export interface CardStats { seed: string; agents: { id: string; card: string; bugs: number; findings: number }[]; personas: CardRow[]; tours: CardRow[]; techniques: CardRow[] }

interface AgentCard { id: string; label: string; persona: string; tour: string; technique: string; seed: number | string }

/** The card each agent held, by agent id. */
export function agentCards(dir: string): Map<string, AgentCard> {
  const out = new Map<string, AgentCard>();
  const folder = join(dir, "agents");
  if (!existsSync(folder)) return out;
  for (const f of readdirSync(folder).filter((x) => x.endsWith(".json"))) {
    try { const a = JSON.parse(readFileSync(join(folder, f), "utf8")); if (a?.card?.label) out.set(a.id, { ...a.card, id: a.id }); } catch { /* a half-written file */ }
  }
  return out;
}

/** Null when no agent in the run held a card. A finding counts for the agent that first filed it. */
export function cardStats(dir: string): CardStats | null {
  const cards = agentCards(dir);
  if (!cards.size) return null;
  const board = boardState(dir).filter((f) => !f.duplicateOf);
  const per = new Map<string, { bugs: number; findings: number }>();
  for (const f of board) {
    const finder = (f.agents?.[0] ?? f.agent);
    if (!cards.has(finder)) continue;
    const p = per.get(finder) ?? { bugs: 0, findings: 0 };
    p.findings++;
    if (f.type === "bug") p.bugs++;
    per.set(finder, p);
  }
  const rows = (key: "persona" | "tour" | "technique") => {
    const m = new Map<string, CardRow>();
    for (const c of cards.values()) {
      const r = m.get(c[key]) ?? { name: c[key], agents: 0, bugs: 0, findings: 0 };
      r.agents++; r.bugs += per.get(c.id)?.bugs ?? 0; r.findings += per.get(c.id)?.findings ?? 0;
      m.set(c[key], r);
    }
    return [...m.values()].sort((a, b) => b.bugs - a.bugs || b.findings - a.findings || a.name.localeCompare(b.name));
  };
  return {
    seed: [...new Set([...cards.values()].map((c) => String(c.seed)))].join(", "),
    agents: [...cards.values()].map((c) => ({ id: c.id, card: c.label, bugs: per.get(c.id)?.bugs ?? 0, findings: per.get(c.id)?.findings ?? 0 })),
    personas: rows("persona"), tours: rows("tour"), techniques: rows("technique"),
  };
}
