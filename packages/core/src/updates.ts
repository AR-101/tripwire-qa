// Keeping the testing engines current, by hand and on purpose. This reads the public registries
// (npm and Maven Central), compares them with the versions Tripwire pins, and says what to do.
// It never installs or changes anything: an update is a pin change someone reviews and tests.
// A release younger than the waiting period is reported as "wait", so a bad or hijacked release
// has time to be noticed before it reaches this project.
import { createRequire } from "node:module";
import { SELENIUM_VERSION } from "./tools/second-engine.ts";
import { REST_ASSURED_VERSION, JUNIT_VERSION, SUREFIRE_VERSION, VITEST_VERSION } from "./engines.ts";
import { ZEROSEC_TESTED } from "./security/zerosec.ts";
import { CODEGRAPH_TESTED } from "./codegraph.ts";

export interface PinnedEngine {
  name: string;
  /** What Tripwire uses it for. */
  job: string;
  source: "npm" | "maven" | "github";
  /** npm package name, group:artifact on Maven Central, or owner/repo on GitHub (its releases). */
  id: string;
  pinned: string;
  /** Where the pin lives, for whoever makes the change. */
  where: string;
  notes: string;
  /** Why this engine stays on its current major version. Newer majors are mentioned, not offered. */
  hold?: string;
}

const installed = (pkg: string): string | undefined => {
  try { return String(createRequire(import.meta.url)(`${pkg}/package.json`).version); } catch { return undefined; }
};

export function pinnedEngines(): PinnedEngine[] {
  return [
    { name: "Playwright", job: "drives the browser", source: "npm", id: "playwright", pinned: installed("playwright") ?? "unknown", where: "packages/core/package.json", notes: "https://github.com/microsoft/playwright/releases" },
    { name: "Selenium WebDriver", job: "second browser engine", source: "npm", id: "selenium-webdriver", pinned: SELENIUM_VERSION, where: "packages/core/package.json and SELENIUM_VERSION in tools/second-engine.ts", notes: "https://github.com/SeleniumHQ/selenium/releases" },
    { name: "REST Assured", job: "runs API checks as Java tests", source: "maven", id: "io.rest-assured:rest-assured", pinned: REST_ASSURED_VERSION, where: "REST_ASSURED_VERSION in packages/core/src/engines.ts", notes: "https://github.com/rest-assured/rest-assured/releases", hold: "the 5 line still runs on Java 8; newer lines need Java 17" },
    { name: "JUnit", job: "runs the Java tests", source: "maven", id: "org.junit.jupiter:junit-jupiter", pinned: JUNIT_VERSION, where: "JUNIT_VERSION in packages/core/src/engines.ts", notes: "https://github.com/junit-team/junit-framework/releases", hold: "the 5 line still runs on Java 8; newer lines need Java 17" },
    { name: "Maven Surefire", job: "reports the Java results", source: "maven", id: "org.apache.maven.plugins:maven-surefire-plugin", pinned: SUREFIRE_VERSION, where: "SUREFIRE_VERSION in packages/core/src/engines.ts", notes: "https://github.com/apache/maven-surefire/releases" },
    { name: "Vitest", job: "runs API checks as JavaScript tests", source: "npm", id: "vitest", pinned: VITEST_VERSION, where: "packages/core/package.json and VITEST_VERSION in packages/core/src/engines.ts", notes: "https://github.com/vitest-dev/vitest/releases" },
    { name: "0security", job: "optional security engine: AI tool config, model files, dependencies", source: "github", id: "0sec-labs/0security", pinned: ZEROSEC_TESTED, where: "ZEROSEC_TESTED in packages/core/src/security/zerosec.ts (the version Tripwire was tested with; people install it themselves)", notes: "https://github.com/0sec-labs/0security/releases" },
    { name: "CodeGraph", job: "optional code map: the pages a change reaches, the files that serve a page", source: "npm", id: "@colbymchenry/codegraph", pinned: CODEGRAPH_TESTED, where: "CODEGRAPH_TESTED in packages/core/src/codegraph.ts (the version Tripwire was tested with; people install it themselves)", notes: "https://github.com/colbymchenry/codegraph/releases" },
  ];
}

const STABLE = /^\d+(\.\d+)*$/;
/** -1, 0 or 1 for dotted numeric versions ("5.10.0" is newer than "5.9.3"). */
export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

export type UpdateState = "current" | "wait" | "update" | "unknown";
export interface UpdateRow extends PinnedEngine {
  latest?: string;
  /** A newer major version that exists but is held back on purpose. */
  newerMajor?: string;
  /** Whole days since the latest release came out. */
  ageDays?: number;
  /** The same major version line as the pin, so less likely to need code changes. */
  sameMajor?: boolean;
  state: UpdateState;
  advice: string;
}

type Fetch = (url: string, init?: { method?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; headers: { get(name: string): string | null } }>;
export interface UpdateOptions { fetch?: Fetch; now?: Date; minAgeDays?: number; engines?: PinnedEngine[]; timeoutMs?: number }

type Found = { version: string; at?: Date; newerMajor?: string };
const major = (v: string) => v.split(".")[0];
/** The newest stable version, or the newest one on the pinned major when the engine is held there. */
function choose(all: string[], e: PinnedEngine, fallback?: string): { version?: string; newerMajor?: string } {
  const stable = all.filter((v) => STABLE.test(v)).sort(compareVersions);
  const newest = fallback && STABLE.test(fallback) ? fallback : stable.at(-1);
  if (!e.hold) return { version: newest ?? fallback };
  const line = stable.filter((v) => major(v) === major(e.pinned)).at(-1);
  return { version: line ?? e.pinned, newerMajor: newest && major(newest) !== major(e.pinned) && compareVersions(newest, e.pinned) > 0 ? newest : undefined };
}

async function latestOnNpm(e: PinnedEngine, get: Fetch, signal: AbortSignal): Promise<Found> {
  const id = e.id.startsWith("@") ? e.id.replace("/", "%2f") : e.id;
  const res = await get(`https://registry.npmjs.org/${id}`, { signal });
  if (!res.ok) throw new Error(`npm answered ${res.status}`);
  const doc = JSON.parse(await res.text()) as { "dist-tags"?: { latest?: string }; time?: Record<string, string> };
  const { version, newerMajor } = choose(Object.keys(doc.time ?? {}), e, doc["dist-tags"]?.latest);
  if (!version) throw new Error("npm gave no latest version");
  const at = doc.time?.[version];
  return { version, at: at ? new Date(at) : undefined, newerMajor };
}

async function latestOnMaven(e: PinnedEngine, get: Fetch, signal: AbortSignal): Promise<Found> {
  const [group, artifact] = e.id.split(":");
  const dir = `https://repo1.maven.org/maven2/${group.replaceAll(".", "/")}/${artifact}`;
  const res = await get(`${dir}/maven-metadata.xml`, { signal });
  if (!res.ok) throw new Error(`Maven Central answered ${res.status}`);
  const { version, newerMajor } = choose([...(await res.text()).matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]), e);
  if (!version) throw new Error("Maven Central listed no stable version");
  let at: Date | undefined;
  try { const head = await get(`${dir}/${version}/${artifact}-${version}.pom`, { method: "HEAD", signal }); const when = head.headers.get("last-modified"); if (head.ok && when) at = new Date(when); } catch { /* the date is a nicety */ }
  return { version, at, newerMajor };
}

async function latestOnGitHub(e: PinnedEngine, get: Fetch, signal: AbortSignal): Promise<Found> {
  const res = await get(`https://api.github.com/repos/${e.id}/releases/latest`, { signal });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const doc = JSON.parse(await res.text()) as { tag_name?: string; published_at?: string; prerelease?: boolean; draft?: boolean };
  const version = doc.tag_name?.replace(/^v/, "");
  if (!version || doc.draft || doc.prerelease) throw new Error("GitHub listed no stable release");
  return { version, at: doc.published_at ? new Date(doc.published_at) : undefined };
}

/** One row per engine: what is pinned, what is newest, how old that release is, and what to do. */
export async function checkUpdates(o: UpdateOptions = {}): Promise<UpdateRow[]> {
  const get = o.fetch ?? (fetch as unknown as Fetch);
  const now = o.now ?? new Date();
  const minAge = o.minAgeDays ?? 14;
  return Promise.all((o.engines ?? pinnedEngines()).map(async (e): Promise<UpdateRow> => {
    try {
      const { version, at, newerMajor } = await ({ npm: latestOnNpm, maven: latestOnMaven, github: latestOnGitHub }[e.source])(e, get, AbortSignal.timeout(o.timeoutMs ?? 20_000));
      const held = newerMajor ? ` ${newerMajor} also exists, but this pin is held: ${e.hold}.` : "";
      const ageDays = at && !Number.isNaN(at.getTime()) ? Math.floor((now.getTime() - at.getTime()) / 86_400_000) : undefined;
      if (!STABLE.test(e.pinned) || !STABLE.test(version)) return { ...e, latest: version, ageDays, state: "unknown", advice: "Could not compare the versions. Look at the release notes." };
      if (compareVersions(version, e.pinned) <= 0) return { ...e, latest: version, newerMajor, ageDays, sameMajor: true, state: "current", advice: `Up to date.${held}` };
      const sameMajor = version.split(".")[0] === e.pinned.split(".")[0];
      if (ageDays !== undefined && ageDays < minAge) return { ...e, latest: version, ageDays, sameMajor, state: "wait", newerMajor, advice: `${version} came out ${ageDays} day${ageDays === 1 ? "" : "s"} ago. Wait until it is ${minAge} days old, then update.${held}` };
      return { ...e, latest: version, ageDays, sameMajor, state: "update", advice: `${version} is ready to try${sameMajor ? "" : " (a new major version: read the release notes for breaking changes)"}. Change the pin in ${e.where}, then run the tests and \`tripwire engines\`.${held}`, newerMajor };
    } catch (err) {
      return { ...e, state: "unknown", advice: `Could not reach the registry: ${err instanceof Error ? err.message : String(err)}` };
    }
  }));
}
