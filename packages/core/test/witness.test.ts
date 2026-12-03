// The video witness: Gemini watches each surviving serious bug's clip and says whether it shows
// the bug, and when. Code decides what the answer means. Scripted model, no keys, no ffmpeg.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postFinding, attackFinding, judgeFinding, boardState, challengeState, challengeSummary, collectBugs, renderBugFile, witnessBugs, witnessResult, createProvider, CostTracker, type LLMProvider, type LLMResponse } from "../src/index.ts";
import { startMock } from "./mock-providers.ts";

let mock: Awaited<ReturnType<typeof startMock>>;
before(async () => { mock = await startMock(); });
after(() => mock.close());

function runWithSurvivors(n: number) {
  const dir = join(mkdtempSync(join(tmpdir(), "tw-witness-")), "tripwire-runs", "run");
  mkdirSync(join(dir, "evidence", "clips"), { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id: "run", challenge: "serious" }));
  writeFileSync(join(dir, "evidence", "first.png"), "png");
  const ids: string[] = [];
  const clips = [];
  for (let i = 0; i < n; i++) {
    writeFileSync(join(dir, "evidence", `fresh-${i}.png`), "png");
    const id = postFinding(dir, { agent: "functional-1", type: "bug", title: `Total shows $0 after coupon ${i}`, page: "/pay", severity: "High", priority: "P1",
      stepsToReproduce: ["Open /pay", "Apply coupon"], expected: "total reduced by 10%", actual: "total shows $0", evidence: [{ kind: "screenshot", path: "evidence/first.png" }] }).entry.id;
    attackFinding(dir, "skeptic-1", id, [], "Checked it on a clean session.");
    judgeFinding(dir, "reviewer-1", id, { reproduced: true, freshEvidence: [`evidence/fresh-${i}.png`], scores: { reproduced: 9, evidence: 8, impact: 8, steps: 8 }, rulings: [], reason: "Reproduced." });
    ids.push(id);
    if (i < n - 1) { // the last bug has no clip
      writeFileSync(join(dir, "evidence", "clips", `${id}.webm`), Buffer.from(`webm-bytes-${i}`));
      clips.push({ findingId: id, file: `evidence/clips/${id}.webm`, source: "evidence/videos/functional-1/a.webm", from: 0, to: 20, seconds: 20, agent: "functional-1", moments: [15], matched: true });
    }
  }
  writeFileSync(join(dir, "evidence", "clips", "clips.json"), JSON.stringify({ version: 1, clips, skipped: [] }));
  return { dir, ids };
}

/** A pretend Gemini that answers from a list, and records what it was sent. */
function gemini(answers: object[]): LLMProvider & { sent: unknown[] } {
  let i = 0;
  const sent: unknown[] = [];
  return {
    id: "google", model: "gemini-3.1-pro-preview", sent,
    async chat(input): Promise<LLMResponse> {
      sent.push(input.messages[0]);
      return { provider: "google", model: "gemini-3.1-pro-preview", text: JSON.stringify(answers[i++]), toolCalls: [], stopReason: "end", usage: { inputTokens: 6000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 }, native: [] };
    },
  };
}

test("witness: the rule is code; only a confident 'no' sinks a bug", () => {
  assert.equal(witnessResult({ shows: "yes", second: 3, saw: "x", confidence: "low" }), "confirms");
  assert.equal(witnessResult({ shows: "no", second: null, saw: "x", confidence: "high" }), "contradicts");
  assert.equal(witnessResult({ shows: "no", second: null, saw: "x", confidence: "low" }), "unclear");
  assert.equal(witnessResult({ shows: "unclear", second: null, saw: "x", confidence: "high" }), "unclear");
});

test("witness: Gemini watches each survivor's clip; a confirmed bug gets its second, a contradicted one goes back to review", async () => {
  const { dir, ids } = runWithSurvivors(3);
  const model = gemini([
    { shows: "yes", second: 14.6, saw: "The order total changes to $0.00 after Apply.", confidence: "high" },
    { shows: "no", second: null, saw: "The total drops from $40 to $36, the expected 10%.", confidence: "high" },
  ]);
  const cost = new CostTracker();
  const sum = await witnessBugs(dir, model, { cost });
  assert.deepEqual(sum.confirmed, [ids[0]]);
  assert.deepEqual(sum.contradicted, [ids[1]]);
  assert.deepEqual(sum.noClip, [ids[2]]);
  // The clip went to the model as video.
  const msg = model.sent[0] as { videos: { mediaType: string; base64: string }[]; content: string };
  assert.equal(msg.videos[0].mediaType, "video/webm");
  assert.equal(Buffer.from(msg.videos[0].base64, "base64").toString(), "webm-bytes-0");
  assert.match(msg.content, /Actual \(the bug\): total shows \$0/);
  assert.ok(cost.totalUsd > 0, "the witness's calls are costed");
  // Code applied the answers.
  const st = challengeState(dir);
  assert.equal(st.get(ids[0])!.witness!.second, 14.6);
  assert.equal(st.get(ids[1])!.outcome!.survived, false);
  assert.match(st.get(ids[1])!.outcome!.reason, /does not show the bug/);
  assert.equal(boardState(dir).find((f) => f.id === ids[1])!.type, "needs_review");
  assert.deepEqual(challengeSummary(dir, "serious").failed, [ids[1]]);
  assert.equal(boardState(dir).find((f) => f.id === ids[2])!.type, "bug", "no clip is noted, never held against the bug");
  // The bug file says what the witness saw, and when.
  const b = collectBugs(dir).find((x) => x.finding.id === ids[0])!;
  assert.match(renderBugFile(b), /Video witness: gemini-3\.1-pro-preview watched the clip and it shows the bug at 0:14: The order total changes to \$0\.00/);
  // A second pass does not watch again.
  assert.equal((await witnessBugs(dir, gemini([]))).watched, 0);
});

test("witness: another provider cannot watch video, so nothing is decided", async () => {
  const { dir } = runWithSurvivors(2);
  const warn: string[] = [];
  const sum = await witnessBugs(dir, { id: "anthropic", model: "claude-opus-5-5", chat: async () => { throw new Error("no"); } }, { onWarn: (m) => warn.push(m) });
  assert.equal(sum.watched, 0);
  assert.match(warn[0], /needs a Gemini model/);
});

test("witness: the Google adapter sends the clip as inline video", async () => {
  const g = createProvider({ provider: "google", model: "gemini-3.1-pro-preview", baseUrl: mock.url, apiKey: "test" });
  await g.chat({ system: "s", messages: [{ role: "user", content: "watch", videos: [{ mediaType: "video/webm", base64: Buffer.from("clip").toString("base64") }] }] }).catch(() => undefined);
  const req = mock.requests.filter((r) => r.format === "google").at(-1)!.body;
  const part = req.contents[0].parts.find((p: any) => p.inlineData);
  assert.equal(part.inlineData.mimeType, "video/webm");
  assert.equal(Buffer.from(part.inlineData.data, "base64").toString(), "clip");
});
