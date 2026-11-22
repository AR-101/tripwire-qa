// The shared engine behind tester cards, the bug challenge round and the crowd: seeded dealing,
// rubric arithmetic and the cost estimate. No keys, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { rng, deal, loadCatalogue, comboCount, cardId, cardNotes, total, judgeChallenge, pickWinner, estimate, estimateLine, CHALLENGE_RUBRIC, type Attack } from "../src/arena/index.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const cat = loadCatalogue(ROOT);

test("rng: the same seed gives the same sequence, a different seed does not", () => {
  const a = rng(7), b = rng(7), c = rng(8);
  const seqA = Array.from({ length: 6 }, () => a.next()), seqB = Array.from({ length: 6 }, () => b.next()), seqC = Array.from({ length: 6 }, () => c.next());
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  assert.ok(seqA.every((n) => n >= 0 && n < 1));
  assert.deepEqual(rng("crowd").shuffle([1, 2, 3, 4, 5]), rng("crowd").shuffle([1, 2, 3, 4, 5]));
  assert.deepEqual([...rng(3).shuffle([1, 2, 3, 4, 5])].sort(), [1, 2, 3, 4, 5]);
});

test("deck: deals repeat exactly with a seed, never repeat a card, and spread evenly", () => {
  assert.ok(comboCount(cat) >= 200, "the shipped catalogue has plenty of cards");
  const one = deal(24, 42, cat).map(cardId), two = deal(24, 42, cat).map(cardId), other = deal(24, 43, cat).map(cardId);
  assert.deepEqual(one, two, "same seed, same deal");
  assert.notDeepEqual(one, other, "another seed deals differently");
  assert.equal(new Set(one).size, 24, "no card twice");
  const cards = deal(24, 42, cat);
  for (const [key, size] of [["persona", cat.personas.length], ["tour", cat.tours.length], ["technique", cat.techniques.length]] as const) {
    const counts = new Map<string, number>();
    for (const c of cards) counts.set(c[key].id, (counts.get(c[key].id) ?? 0) + 1);
    assert.equal(counts.size, size, `every ${key} is used`);
    const v = [...counts.values()];
    assert.ok(Math.max(...v) - Math.min(...v) <= 2, `${key}s are spread evenly (${v.join(",")})`);
  }
  // The whole deck can be dealt without a repeat, and one more is refused.
  assert.equal(new Set(deal(comboCount(cat), 1, cat).map(cardId)).size, comboCount(cat));
  assert.throws(() => deal(comboCount(cat) + 1, 1, cat), /different cards exist/);
  assert.throws(() => deal(0, 1, cat), /at least one/);
});

test("deck: an agent's card notes name the persona, tour and technique, and keyboard-only says so", () => {
  const kb = deal(comboCount(cat), 5, cat).find((c) => c.persona.profile.keyboardOnly)!;
  const notes = cardNotes(kb);
  assert.match(notes, /Keyboard-only user/);
  assert.match(notes, /never browser\.click/);
  assert.match(notes, new RegExp(kb.tour.name));
  assert.match(notes, new RegExp(kb.technique.name));
});

const attack = (n: number, level: Attack["level"], state: Attack["state"]): Attack => ({ n, level, title: `attack ${n}`, problem: "p", by: "skeptic-1", state });
const good = { reproduced: 9, evidence: 8, impact: 8, steps: 7 };

test("rubric: weighted totals, and incomplete scores never pass", () => {
  assert.equal(total(CHALLENGE_RUBRIC, { reproduced: 10, evidence: 10, impact: 10, steps: 10 }).total, 100);
  assert.equal(total(CHALLENGE_RUBRIC, good).total, 82);
  const bad = total(CHALLENGE_RUBRIC, { reproduced: 11, evidence: 5, impact: 5 });
  assert.equal(bad.problems.length, 2);
  assert.equal(judgeChallenge({ scores: { reproduced: 9 }, attacks: [], reproduced: true, freshEvidence: 2 }).survived, false);
});

test("challenge: the fatal rule beats any score, a FATAL attack must be beaten, and the pass mark holds", () => {
  const survived = judgeChallenge({ scores: good, attacks: [attack(1, "MAJOR", "rebutted"), attack(2, "MINOR", "conceded")], reproduced: true, freshEvidence: 2 });
  assert.equal(survived.survived, true);
  assert.equal(survived.beaten.length, 1);
  assert.equal(survived.standing.length, 1, "a conceded MINOR is listed but does not sink the bug");

  const noRepro = judgeChallenge({ scores: { reproduced: 10, evidence: 10, impact: 10, steps: 10 }, attacks: [], reproduced: false, freshEvidence: 3 });
  assert.equal(noRepro.survived, false);
  assert.match(noRepro.reason, /not reproduced/);
  assert.equal(judgeChallenge({ scores: good, attacks: [], reproduced: true, freshEvidence: 0 }).survived, false, "no fresh evidence, no confirmation");

  for (const state of ["open", "conceded", "standing"] as const) {
    const r = judgeChallenge({ scores: good, attacks: [attack(1, "FATAL", state)], reproduced: true, freshEvidence: 2 });
    assert.equal(r.survived, false, `a FATAL attack left ${state} sinks it`);
    assert.match(r.reason, /FATAL/);
  }
  assert.equal(judgeChallenge({ scores: good, attacks: [attack(1, "FATAL", "rebutted")], reproduced: true, freshEvidence: 2 }).survived, true);
  const weak = judgeChallenge({ scores: { reproduced: 6, evidence: 4, impact: 5, steps: 5 }, attacks: [], reproduced: true, freshEvidence: 1 });
  assert.equal(weak.survived, false);
  assert.match(weak.reason, /pass mark/);
});

test("arena: a fatal entry never wins, otherwise the higher total does", () => {
  assert.equal(pickWinner([{ id: "a", total: 90, fatal: true }, { id: "b", total: 40, fatal: false }])!.id, "b");
  assert.equal(pickWinner([{ id: "a", total: 70, fatal: false }, { id: "b", total: 71, fatal: false }])!.id, "b");
  assert.equal(pickWinner([]), undefined);
});

test("estimate: priced models give a range, local models cost nothing, unpriced models say so", () => {
  const priced = estimate([{ agents: 20, callsPerAgent: 15, provider: "anthropic", model: "claude-haiku-5-5" }]);
  assert.equal(priced.calls, 300);
  assert.ok(priced.usdLow! > 0 && priced.usdHigh! > priced.usdLow!);
  assert.match(estimateLine(priced), /20 agents, about 300 model calls, about \$/);
  const local = estimate([{ agents: 5, callsPerAgent: 10, provider: "ollama", model: "qwen3:8b" }]);
  assert.equal(local.usdHigh, 0);
  const unknown = estimate([{ agents: 5, callsPerAgent: 10, provider: "openai", model: "some-new-model" }]);
  assert.equal(unknown.usdLow, null);
  assert.deepEqual(unknown.unpriced, ["some-new-model"]);
  assert.match(estimateLine(unknown), /cost unknown/);
});
