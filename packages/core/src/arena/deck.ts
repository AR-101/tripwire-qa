// Tester cards: every agent in a crowd gets the same scope and a different card, so twenty
// testers do not all try the same twenty things. A card is one persona, one tour and one
// technique from playbooks/cards.json. Deals are seeded, never repeat a card, and spread every
// persona, tour and technique as evenly as the numbers allow.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { rng } from "./rng.ts";

/** What a persona changes in the real browser. Every field maps to a Playwright setting. */
export const PersonaProfile = z.object({
  viewport: z.string().regex(/^\d{3,4}x\d{3,4}$/).optional().describe("like 390x844"),
  touch: z.boolean().optional(),
  locale: z.string().optional().describe("like en-GB"),
  reducedMotion: z.boolean().optional(),
  network: z.enum(["normal", "fast-3g", "slow-3g", "high-latency"]).optional(),
  colorScheme: z.enum(["light", "dark"]).optional(),
  keyboardOnly: z.boolean().optional().describe("the tester may only use the keyboard"),
});
export type PersonaProfileT = z.infer<typeof PersonaProfile>;

const Entry = z.object({ id: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(2), how: z.string().min(10) });
const Persona = Entry.extend({ profile: PersonaProfile.default({}), patience: z.number().int().min(5).max(80).optional().describe("steps before this user gives up") });
export const Catalogue = z.object({ version: z.number().int(), personas: z.array(Persona).min(2), tours: z.array(Entry).min(2), techniques: z.array(Entry).min(2) });
export type CatalogueT = z.infer<typeof Catalogue>;
export type PersonaT = z.infer<typeof Persona>;
export type EntryT = z.infer<typeof Entry>;

export interface Card { persona: PersonaT; tour: EntryT; technique: EntryT }
export const cardId = (c: Card) => `${c.persona.id}+${c.tour.id}+${c.technique.id}`;
export const cardLabel = (c: Card) => `${c.persona.name} · ${c.tour.name} · ${c.technique.name}`;

export function loadCatalogue(root: string): CatalogueT {
  // A project's own playbooks/cards.json wins; otherwise the one Tripwire ships with.
  const file = [join(root, "playbooks", "cards.json"), join(import.meta.dirname, "..", "..", "..", "..", "playbooks", "cards.json")].find((f) => existsSync(f));
  if (!file) throw new Error("playbooks/cards.json is missing. It holds the personas, tours and techniques that tester cards are dealt from.");
  const parsed = Catalogue.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error(`playbooks/cards.json: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  for (const key of ["personas", "tours", "techniques"] as const) {
    const ids = parsed.data[key].map((e) => e.id);
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice) throw new Error(`playbooks/cards.json: ${key} has the id "${twice}" twice.`);
  }
  return parsed.data;
}

export const comboCount = (c: CatalogueT) => c.personas.length * c.tours.length * c.techniques.length;

/**
 * Deals n different cards. Each list is shuffled once with the seed, then walked round and round,
 * so a deal of 12 from 6 personas uses each persona exactly twice. When walking would repeat a
 * card, the technique (then the tour) steps forward until the card is new.
 */
export function deal(n: number, seed: string | number, cat: CatalogueT): Card[] {
  if (!Number.isInteger(n) || n < 1) throw new Error("A deal needs at least one card.");
  if (n > comboCount(cat)) throw new Error(`Only ${comboCount(cat)} different cards exist (${cat.personas.length} personas x ${cat.tours.length} tours x ${cat.techniques.length} techniques). Asked for ${n}.`);
  const r = rng(seed);
  const P = r.shuffle(cat.personas), T = r.shuffle(cat.tours), Q = r.shuffle(cat.techniques);
  const used = new Set<string>();
  const out: Card[] = [];
  for (let i = 0; i < n; i++) {
    const p = i % P.length;
    let t = (i + Math.floor(i / P.length)) % T.length;
    let q = (i + Math.floor(i / (P.length * T.length))) % Q.length;
    let tries = 0;
    while (used.has(`${p}|${t}|${q}`)) {
      q = (q + 1) % Q.length;
      if (++tries % Q.length === 0) t = (t + 1) % T.length;
      if (tries > T.length * Q.length) throw new Error("Could not deal a new card. This is a bug in the dealer.");
    }
    used.add(`${p}|${t}|${q}`);
    out.push({ persona: P[p], tour: T[t], technique: Q[q] });
  }
  return out;
}

/** The lines an agent reads about its own card. The scope it shares with the others is added elsewhere, word for word. */
export function cardNotes(c: Card): string {
  const p = c.persona.profile;
  const setup = [p.viewport && `screen ${p.viewport}`, p.touch && "touch", p.locale && `locale ${p.locale}`, p.reducedMotion && "reduced motion", p.network && p.network !== "normal" && `${p.network} network`, p.colorScheme && `${p.colorScheme} theme`].filter(Boolean).join(", ");
  return [
    "## Your card",
    "Every tester in this crowd got the same scope. Your card is what makes you different. Use it for real: a generic pass with the card's name on top finds what everyone else finds.",
    `- **Who you are: ${c.persona.name}.** ${c.persona.how}${setup ? ` Your browser is already set up for it (${setup}).` : ""}${p.keyboardOnly ? " Use the keyboard only: browser.press and browser.fill, never browser.click." : ""}`,
    `- **Your tour: ${c.tour.name}.** ${c.tour.how}`,
    `- **Your technique: ${c.technique.name}.** ${c.technique.how}`,
    "Say nothing about the card in bug titles. The card is recorded for you.",
  ].join("\n");
}
