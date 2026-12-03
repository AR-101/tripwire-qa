// The video witness: one more check in the challenge round. For every serious bug that survived
// the Reviewer, Gemini watches the bug's clip (cut from the agents' session videos) and says
// whether the clip really shows the bug, and the second it happens. Code, not the model, decides
// what that means: a clip that clearly shows the opposite of the claim sends the bug back to
// needs_review; an unclear clip or a missing one is noted and changes nothing.
import { readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { boardState, postFinding } from "./board.ts";
import { makeClips, readClips, type Clip } from "./clips.ts";
import { appendChallenge, challengeState, type WitnessRecord } from "./challenge.ts";
import { chatStructured, type LLMProvider } from "./llm/index.ts";
import type { CostTracker } from "./cost.ts";

/** Gemini takes inline video up to about 20 MB per request; bigger clips are skipped, not squeezed. */
export const WITNESS_MAX_BYTES = 18 * 1024 * 1024;
export const WITNESS_ID = "video-witness";

export const WitnessOutput = z.object({
  shows: z.enum(["yes", "no", "unclear"]).describe("yes: the clip shows the actual result claimed; no: the clip shows the expected (correct) behaviour or something that contradicts the claim; unclear: the clip does not let you tell"),
  second: z.number().nullable().describe("seconds into the clip where the bug (the actual result) is first visible; null if it never is"),
  saw: z.string().describe("what is on screen at that moment, in one or two plain sentences"),
  confidence: z.enum(["low", "medium", "high"]),
});
export type WitnessOutputT = z.infer<typeof WitnessOutput>;

const SYSTEM = [
  "You are the video witness in a QA team's challenge round.",
  "You watch a short screen recording of a browser session and decide whether it really shows the bug that was reported.",
  "Judge only what you can see in the video. The write-up may be wrong; do not take it on trust.",
  "Say yes only if the actual result claimed is visible on screen. Say no if the video shows the expected, correct behaviour or clearly contradicts the claim. Say unclear if the clip is too short, cut off, blurred or shows something else.",
  "Give the second (from the start of this clip) where the actual result is first visible.",
].join("\n");

/** The code rule: what Gemini's answer means for the bug. */
export function witnessResult(o: WitnessOutputT): WitnessRecord["result"] {
  if (o.shows === "yes") return "confirms";
  if (o.shows === "no" && o.confidence !== "low") return "contradicts";
  return "unclear";
}

export interface WitnessSummary { watched: number; confirmed: string[]; contradicted: string[]; unclear: string[]; noClip: string[] }

/**
 * Watches the clip of every serious bug that survived the challenge and has not been watched yet.
 * `provider` must be a Gemini model (video in). Never throws for one bug; problems are recorded.
 */
export async function witnessBugs(dir: string, provider: LLMProvider, opts: { cost?: CostTracker; signal?: AbortSignal; onWarn?: (m: string) => void } = {}): Promise<WitnessSummary> {
  const sum: WitnessSummary = { watched: 0, confirmed: [], contradicted: [], unclear: [], noClip: [] };
  if (provider.id !== "google") { opts.onWarn?.(`The video witness needs a Gemini model; ${provider.id}:${provider.model} cannot watch video, so the clips were not watched.`); return sum; }
  const state = challengeState(dir);
  const board = new Map(boardState(dir).map((f) => [f.id, f]));
  const due = [...state.values()].filter((s) => s.outcome?.survived && !s.witness && board.get(s.findingId)?.type === "bug");
  if (!due.length) return sum;
  let clips: Clip[] = readClips(dir);
  if (due.some((s) => !clips.some((c) => c.findingId === s.findingId))) {
    try { clips = (await makeClips(dir)).clips; } catch (e) { opts.onWarn?.(`Clips for the video witness could not be cut: ${(e as Error).message}`); }
  }
  const model = `${provider.id}:${provider.model}`;
  for (const s of due) {
    if (opts.signal?.aborted) break;
    const f = board.get(s.findingId)!;
    const clip = clips.find((c) => c.findingId === s.findingId);
    const record = (w: WitnessRecord) => appendChallenge(dir, { kind: "witness", findingId: s.findingId, at: new Date().toISOString(), by: WITNESS_ID, ...w });
    if (!clip || !existsSync(join(dir, clip.file))) { record({ model, result: "no-clip", saw: "No session video covers this bug, so there was nothing to watch." }); sum.noClip.push(s.findingId); continue; }
    const bytes = statSync(join(dir, clip.file)).size;
    if (bytes > WITNESS_MAX_BYTES) { record({ model, clip: clip.file, result: "no-clip", saw: `The clip is ${Math.round(bytes / 1048576)} MB, over the ${WITNESS_MAX_BYTES / 1048576} MB that can be sent inline, so it was not watched.` }); sum.noClip.push(s.findingId); continue; }
    const claim = [
      `Bug ${f.id}: ${f.title}`,
      f.page ? `Page: ${f.page}` : "",
      f.stepsToReproduce?.length ? `Steps:\n${f.stepsToReproduce.map((x, i) => `${i + 1}. ${x}`).join("\n")}` : "",
      `Expected: ${f.expected ?? "not recorded"}`,
      `Actual (the bug): ${f.actual ?? "not recorded"}`,
      `The clip is ${Math.round(clip.seconds)} seconds long.${clip.moments.length ? ` The tester saved evidence at about ${clip.moments.map((m) => `${Math.round(m)} s`).join(", ")} into the clip.` : ""}`,
      "Does this video really show the actual result above?",
    ].filter(Boolean).join("\n");
    try {
      const base64 = readFileSync(join(dir, clip.file)).toString("base64");
      const { data, responses } = await chatStructured(provider, { system: SYSTEM, messages: [{ role: "user", content: claim, videos: [{ mediaType: clip.file.endsWith(".mp4") ? "video/mp4" : "video/webm", base64 }] }], maxTokens: 4000, signal: opts.signal }, WitnessOutput);
      for (const r of responses) opts.cost?.add(WITNESS_ID, r.provider, r.model, r.usage);
      const result = witnessResult(data);
      const second = data.second === null ? null : Math.max(0, Math.min(clip.seconds, Math.round(data.second * 10) / 10));
      record({ model: responses.at(-1)?.model ?? provider.model, clip: clip.file, result, second, saw: data.saw.trim(), confidence: data.confidence });
      sum.watched++;
      if (result === "confirms") sum.confirmed.push(f.id);
      else if (result === "unclear") sum.unclear.push(f.id);
      else {
        sum.contradicted.push(f.id);
        postFinding(dir, { agent: WITNESS_ID, updates: f.id, type: "needs_review", reviewNote: `Did not survive the challenge. The video witness watched ${clip.file} and it does not show the bug: ${data.saw.trim()}` });
      }
    } catch (e) {
      record({ model, clip: clip.file, result: "unclear", saw: `The witness could not watch the clip: ${(e as Error).message.slice(0, 200)}` });
      sum.unclear.push(f.id);
    }
  }
  return sum;
}

/** "the clip shows it at 0:14: the total reads $0" for bug files and the report. */
export function witnessLine(w: WitnessRecord): string {
  const at = typeof w.second === "number" ? ` at ${Math.floor(w.second / 60)}:${String(Math.floor(w.second % 60)).padStart(2, "0")}` : "";
  const who = w.model.replace(/^[a-z]+:/, "");
  if (w.result === "confirms") return `${who} watched the clip and it shows the bug${at}: ${w.saw}`;
  if (w.result === "contradicts") return `${who} watched the clip and it does not show the bug: ${w.saw}`;
  if (w.result === "no-clip") return w.saw;
  return `${who} watched the clip and could not tell${w.confidence ? ` (confidence ${w.confidence})` : ""}: ${w.saw}`;
}
