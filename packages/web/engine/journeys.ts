// Saved journeys for the dashboard: list the journeys runs have saved (the newest copy of each)
// and replay them by code. No model is involved, so a replay costs nothing.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import {
  Guard, KillSwitch, RateLimiter, Vault, describeStep, listJourneys, loadConfig, readJourneyResult, repairJourney, replayJourney,
  saveJourney, saveJourneyResult, type Journey, type JourneyLast, type TripwireConfig,
} from "@tripwire/core";
import { HttpError, ROOT, RUNS_DIR, RUN_ID } from "./paths.ts";
import { getProject, projectConfig } from "./projects.ts";

interface Found { id: string; runId: string; dir: string; file: string; journey: Journey }

const way = (t: object) => Object.entries(t).filter(([k]) => k !== "exact" && k !== "nth").map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(" ");

function find(): Found[] {
  if (!existsSync(RUNS_DIR)) return [];
  const byName = new Map<string, Found>();
  for (const runId of readdirSync(RUNS_DIR).filter((d) => RUN_ID.test(d)).sort()) {
    const dir = join(RUNS_DIR, runId);
    for (const j of listJourneys(dir)) byName.set(j.journey.name, { id: `${runId}/${basename(j.file, ".json")}`, runId, dir, ...j });
  }
  return [...byName.values()].sort((a, b) => a.journey.name.localeCompare(b.journey.name));
}

const view = (f: Found, last: JourneyLast | undefined = readJourneyResult(f.file)) => ({
  id: f.id, name: f.journey.name, kind: f.journey.kind, start: f.journey.start, steps: f.journey.steps.map(describeStep),
  runId: f.runId, savedBy: f.journey.savedBy, savedAt: f.journey.savedAt,
  ...(last ? { last: { at: last.at, outcome: last.outcome, good: last.good, ms: last.ms, failedStep: last.failedStep, repairs: last.repairs.map((r) => ({ step: r.step, from: way(r.from), to: way(r.to) })) } } : {}),
});

export const savedJourneys = () => find().map((f) => view(f));

/** The config of the project the run belonged to, so a journey replays against that project's target and accounts. */
async function configFor(dir: string): Promise<TripwireConfig> {
  try {
    const meta = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as { projectId?: string };
    if (meta.projectId) return await projectConfig(await getProject(meta.projectId));
  } catch { /* a run made from the terminal has no dashboard project */ }
  return loadConfig(ROOT);
}

const ReplayInput = z.object({ ids: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\/[a-z0-9-]{1,60}$/)).max(50).optional(), repair: z.boolean().optional() });
let busy = false;

/** Replays the picked journeys (all of them when none are picked), one after another. */
export async function replaySaved(raw: unknown) {
  const input = ReplayInput.parse(raw ?? {});
  const all = find();
  const picked = input.ids ? all.filter((f) => input.ids!.includes(f.id)) : all;
  if (!picked.length) throw new HttpError(404, "No saved journeys to replay.");
  if (busy) throw new HttpError(409, "A replay is already going. Give it a moment.");
  busy = true;
  try {
    const out = [];
    for (const f of picked) {
      const cfg = await configFor(f.dir);
      if (!cfg.targets.length) throw new HttpError(400, `"${f.journey.name}" has no target to replay against.`);
      const base = cfg.targets[0].url;
      const vault = Vault.fromConfig(cfg);
      let last: JourneyLast;
      try {
        const r = await replayJourney({ journey: f.journey, baseUri: base, guard: new Guard(cfg), rate: new RateLimiter(), kill: new KillSwitch(), vault, runDir: f.dir });
        last = saveJourneyResult(f.file, r);
        // Saving a repair keeps what the journey expects exactly as it was: only the way an element is found moves.
        if (input.repair && r.repairs.length) { saveJourney(f.dir, base, repairJourney(f.journey, r.repairs), vault); last = saveJourneyResult(f.file, { ...r, repairs: [] }); }
      } catch (e) {
        throw new HttpError(400, `"${f.journey.name}" could not be replayed: ${(e as Error).message.split("\n")[0]}`);
      }
      out.push(view(f, last));
    }
    return { journeys: out };
  } finally { busy = false; }
}
