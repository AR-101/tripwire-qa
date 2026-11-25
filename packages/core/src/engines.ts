// Which testing engine does which job. Tripwire drives browsers with Playwright and calls
// APIs with its own HTTP client. Two more open-source engines back those up:
//   - Selenium WebDriver replays a journey in a second, independent browser driver.
//   - REST Assured (Java) is the form API checks are handed over in, as runnable tests.
// The picker below is plain code, so the same project always gets the same answer, and
// every choice comes with its reason. Models never choose an engine.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync, type SpawnOptionsWithoutStdio } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { z } from "zod";
import { defineTool } from "./tools/registry.ts";

export type Stack = "java" | "node" | "python" | "dotnet" | "ruby" | "go" | "php";
const STACK_FILES: [Stack, string[]][] = [
  ["java", ["pom.xml", "build.gradle", "build.gradle.kts"]],
  ["node", ["package.json"]],
  ["python", ["pyproject.toml", "requirements.txt", "Pipfile"]],
  ["dotnet", ["global.json", "Directory.Build.props"]],
  ["ruby", ["Gemfile"]],
  ["go", ["go.mod"]],
  ["php", ["composer.json"]],
];

/** What the project under test is written in, from the files at the top of its repository. */
export function detectStack(repoRoot?: string): Stack[] {
  if (!repoRoot || !existsSync(repoRoot)) return [];
  return STACK_FILES.filter(([, files]) => files.some((f) => existsSync(join(repoRoot, f)))).map(([s]) => s);
}

export interface Toolchain {
  /** Major version of the Java development kit found (one with a compiler), if any. */
  java?: number;
  maven: boolean;
  /** Where that Java kit lives. */
  javaHome?: string;
  /** The Maven launcher to run. */
  mvn?: string;
}

const WIN = process.platform === "win32";
const onPath = (names: string[]) => {
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) for (const n of names) { const f = join(dir, n); if (existsSync(f)) return f; }
  return undefined;
};
const subdirs = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name)); } catch { return []; } };

/** A Java kit with a compiler at this folder, and its major version ("1.8" is 8). */
function jdkAt(home?: string): { home: string; major: number } | undefined {
  if (!home || !existsSync(join(home, "bin", WIN ? "javac.exe" : "javac"))) return undefined;
  let text = "";
  try { text = readFileSync(join(home, "release"), "utf8"); } catch { /* older kits have no release file */ }
  let v = /JAVA_VERSION="(\d+)(?:\.(\d+))?/.exec(text);
  if (!v) { try { const r = spawnSync(join(home, "bin", WIN ? "java.exe" : "java"), ["-version"], { encoding: "utf8", timeout: 15_000 }); v = /version "(\d+)(?:\.(\d+))?/.exec(`${r.stdout}\n${r.stderr}`); } catch { /* not runnable */ } }
  if (!v) return undefined;
  return { home, major: v[1] === "1" ? Number(v[2]) : Number(v[1]) };
}

/**
 * Finds a Java development kit and Maven without changing anything on the computer.
 * Java: TRIPWIRE_JAVA_HOME, JAVA_HOME, javac on the PATH, then the usual install folders (newest wins).
 * Maven: TRIPWIRE_MAVEN_HOME, MAVEN_HOME, mvn on the PATH, then ~/.tripwire/tools/apache-maven-*.
 */
export function toolchain(env: NodeJS.ProcessEnv = process.env): Toolchain {
  const javac = onPath([WIN ? "javac.exe" : "javac"]);
  let fromPath: string | undefined;
  try { fromPath = javac ? dirname(dirname(realpathSync(javac))) : undefined; } catch { /* broken link */ }
  const roots = WIN
    ? ["Microsoft", "Java", "Eclipse Adoptium", "Amazon Corretto", "Zulu", "BellSoft"].map((v) => join(env.ProgramFiles ?? "C:\\Program Files", v))
    : process.platform === "darwin" ? ["/Library/Java/JavaVirtualMachines"] : ["/usr/lib/jvm"];
  const installed = roots.flatMap(subdirs).flatMap((d) => [d, join(d, "Contents", "Home")]).map(jdkAt).filter((j): j is { home: string; major: number } => !!j).sort((a, b) => b.major - a.major);
  const jdk = jdkAt(env.TRIPWIRE_JAVA_HOME) ?? jdkAt(env.JAVA_HOME) ?? jdkAt(fromPath) ?? installed[0];

  const launcher = (home?: string) => { if (!home) return undefined; const f = join(home, "bin", WIN ? "mvn.cmd" : "mvn"); return existsSync(f) ? f : undefined; };
  const local = subdirs(join(homedir(), ".tripwire", "tools")).filter((d) => /apache-maven-/.test(d)).sort().reverse();
  const mvn = launcher(env.TRIPWIRE_MAVEN_HOME) ?? launcher(env.MAVEN_HOME) ?? onPath(WIN ? ["mvn.cmd"] : ["mvn"]) ?? local.map(launcher).find(Boolean);
  return { java: jdk?.major, javaHome: jdk?.home, maven: !!mvn, mvn };
}

/** Can the generated tests run on this computer? */
export const canRunJava = (t: Toolchain): t is Toolchain & { java: number; javaHome: string; mvn: string } => !!t.mvn && !!t.javaHome && !!t.java && t.java >= 8;

export type Check = "ui" | "api";
export interface EnginePick {
  /** The engine that does the testing. */
  primary: string;
  /** The independent engine that re-checks results, when one is available. */
  second?: string;
  /** The format checks are handed to the developer in. */
  handover?: string;
  why: string[];
}

export interface PickInput { check: Check; stack: Stack[]; selenium: boolean; env?: "staging" | "preview" | "production"; tools?: Toolchain }

export function pickEngines(i: PickInput): EnginePick {
  const why: string[] = [];
  if (i.check === "ui") {
    const pick: EnginePick = { primary: "Playwright", why };
    why.push("Playwright drives the browser: it records video and traces and holds the allowlist on every request.");
    if (i.env === "production") why.push("Production target: the second engine stays off, because Selenium cannot enforce the read-only rules.");
    else if (i.selenium) { pick.second = "Selenium WebDriver"; why.push("Selenium replays key results in a separate driver, so a bug or a pass never rests on one tool."); }
    else why.push("Selenium could not start Chrome here, so results are checked twice with Playwright only.");
    return pick;
  }
  const pick: EnginePick = { primary: "Tripwire HTTP client", why };
  why.push("API calls go through Tripwire's own client: allowlist, rate limit and the production rules apply to every request.");
  if (i.stack.includes("java")) { pick.handover = "REST Assured"; why.push("The project is Java, so API checks are handed over as REST Assured tests the team can drop into its suite."); }
  else if (i.stack.includes("node")) { pick.handover = "Vitest"; why.push("The project is Node, so API checks are handed over as Vitest tests the team can drop into its suite."); }
  else why.push(`The project is ${i.stack.length ? i.stack.join(" and ") : "not linked to a repository"}; tests are still written on request, as Vitest (JavaScript) or REST Assured (Java).`);
  if (pick.handover === "Vitest") { pick.second = "Vitest"; why.push("Exported checks are run once with Vitest, so the test files handed over are known to work. It shares Node's fetch with Tripwire's client, so it checks the files, not the network stack."); return pick; }
  if (i.tools && canRunJava(i.tools)) { pick.second = "REST Assured"; why.push("Java and Maven are here, so exported checks are run once with REST Assured and compared with what Tripwire's client saw."); }
  else if (pick.handover && i.tools) why.push("A Java development kit and Maven are not both on this computer, so the REST Assured tests are written but not run here.");
  return pick;
}

// ---------- REST Assured handover ----------

export const ApiCheckSchema = z.object({
  name: z.string().describe("what the check proves, in plain words: 'another user cannot read my booking'"),
  method: z.string().default("GET"),
  path: z.string().describe("path and query on the target, starting with /"),
  headers: z.record(z.string(), z.string()).optional().describe("request headers. Never put a real password, token or cookie here: write ${ENV_NAME} and it is read from the environment"),
  body: z.string().optional().describe("request body as text (JSON as a string)"),
  expectStatus: z.number().int().min(100).max(599),
  expectBodyContains: z.array(z.string()).max(8).optional(),
  expectBodyLacks: z.array(z.string()).max(8).optional(),
  failsToday: z.boolean().optional().describe("true when this check describes how a bug you found should behave once fixed, so it fails today. Leave out for behaviour that holds today"),
});
export type ApiCheck = z.infer<typeof ApiCheckSchema>;

export const REST_ASSURED_VERSION = "5.5.7";
export const JUNIT_VERSION = "5.14.4";
export const SUREFIRE_VERSION = "3.5.5";
/** The Vitest release written into exported JavaScript tests. */
export const VITEST_VERSION = "5.1.0";
const javaString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t")}"`;
/** "${NAME}" in a header value becomes System.getenv("NAME"), so no secret is ever written to the file. */
const headerValue = (v: string) => { const m = /^\$\{([A-Z0-9_]+)\}$/.exec(v.trim()); return m ? `System.getenv("${m[1]}")` : javaString(v); };
const methodName = (s: string, i: number) => { const w = s.replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean); const n = w.map((x, k) => (k ? x[0].toUpperCase() + x.slice(1) : x.toLowerCase())).join(""); return /^[a-z]/.test(n) ? n.slice(0, 80) : `check${i + 1}`; };
export const className = (s: string) => { const n = s.replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1)).join(""); return `${/^[A-Z]/.test(n) ? n.slice(0, 60) : `Api${n.slice(0, 57)}`}Test`; };

const envName = (v: string) => /^\$\{([A-Z0-9_]+)\}$/.exec(v.trim())?.[1];

/** The Java method name of each check, in order. Two checks with the same name still get two names. */
export function methodNames(checks: Pick<ApiCheck, "name">[]): string[] {
  const seen = new Set<string>();
  return checks.map((c, i) => { let m = methodName(c.name, i); while (seen.has(m)) m += "_"; seen.add(m); return m; });
}

/**
 * One JUnit 5 class of REST Assured tests. The base address comes from TRIPWIRE_BASE_URI, with the tested
 * target as the default. Redirects are not followed, the same as Tripwire's own client, so a 302 stays a 302.
 * A check that needs a value from the environment is skipped, not failed, when that value is not set.
 */
export function renderRestAssured(name: string, baseUri: string, checks: ApiCheck[]): string {
  const cls = className(name);
  const names = methodNames(checks);
  let assumes = false;
  const tests = checks.map((c, i) => {
    const needs = [...new Set(Object.values(c.headers ?? {}).map(envName).filter((n): n is string => !!n))];
    if (needs.length) assumes = true;
    const given = [
      "            .redirects().follow(false)",
      ...Object.entries(c.headers ?? {}).map(([k, v]) => `            .header(${javaString(k)}, ${headerValue(v)})`),
      ...(c.body !== undefined ? [`            .body(${javaString(c.body)})`] : []),
    ];
    const then = [
      `            .statusCode(${c.expectStatus})`,
      ...(c.expectBodyContains ?? []).map((t) => `            .body(containsString(${javaString(t)}))`),
      ...(c.expectBodyLacks ?? []).map((t) => `            .body(not(containsString(${javaString(t)})))`),
    ];
    return [
      ...(c.failsToday ? ["    // How this should behave once the bug is fixed. It failed when Tripwire wrote it."] : []),
      "    @Test",
      `    @DisplayName(${javaString(c.name)})`,
      `    void ${names[i]}() {`,
      ...needs.map((n) => `        assumeTrue(System.getenv("${n}") != null, "Set ${n} to run this check");`),
      "        given()",
      ...given,
      "        .when()",
      `            .request(${javaString(c.method.toUpperCase())}, ${javaString(c.path)})`,
      "        .then()",
      ...then.slice(0, -1),
      `${then.at(-1)};`,
      "    }",
    ].join("\n");
  });
  return `// Written by Tripwire QA from checks its agents ran. Run with: mvn test
import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
${assumes ? "import static org.junit.jupiter.api.Assumptions.assumeTrue;\n" : ""}
import io.restassured.RestAssured;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ${cls} {
    @BeforeAll
    static void target() {
        String base = System.getenv("TRIPWIRE_BASE_URI");
        RestAssured.baseURI = base != null && !base.isEmpty() ? base : ${javaString(baseUri.replace(/\/$/, ""))};
    }

${tests.join("\n\n")}
}
`;
}

export const REST_ASSURED_POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>qa.tripwire</groupId>
  <artifactId>api-checks</artifactId>
  <version>1.0.0</version>
  <properties>
    <maven.compiler.source>1.8</maven.compiler.source>
    <maven.compiler.target>1.8</maven.compiler.target>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency><groupId>io.rest-assured</groupId><artifactId>rest-assured</artifactId><version>${REST_ASSURED_VERSION}</version><scope>test</scope></dependency>
    <dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>${JUNIT_VERSION}</version><scope>test</scope></dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-surefire-plugin</artifactId><version>${SUREFIRE_VERSION}</version></plugin>
    </plugins>
  </build>
</project>
`;

/** Writes the Maven project (once) and one test class under <runDir>/exports/rest-assured. Returns run-relative paths. */
export function writeRestAssured(runDir: string, name: string, baseUri: string, checks: ApiCheck[]) {
  const dir = join(runDir, "exports", "rest-assured");
  const src = join(dir, "src", "test", "java");
  mkdirSync(src, { recursive: true });
  if (!existsSync(join(dir, "pom.xml"))) writeFileSync(join(dir, "pom.xml"), REST_ASSURED_POM);
  const file = `${className(name)}.java`;
  writeFileSync(join(src, file), renderRestAssured(name, baseUri, checks));
  return { project: "exports/rest-assured", file: `exports/rest-assured/src/test/java/${file}` };
}

// ---------- Vitest handover (JavaScript and TypeScript projects) ----------

const js = (s: string) => JSON.stringify(s);
/** Test titles, in order. Two checks with the same name still get two titles. */
export function testTitles(checks: Pick<ApiCheck, "name">[]): string[] {
  const seen = new Map<string, number>();
  return checks.map((c) => { const n = (seen.get(c.name) ?? 0) + 1; seen.set(c.name, n); return n > 1 ? `${c.name} (${n})` : c.name; });
}
export const fileName = (s: string) => `${s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "api"}.test.mjs`;

/**
 * One Vitest file of API checks that use the built-in fetch. Same rules as the Java form: the base address
 * comes from TRIPWIRE_BASE_URI, redirects are not followed, and a check that needs a value from the
 * environment is skipped, not failed, when that value is not set.
 */
export function renderVitest(baseUri: string, checks: ApiCheck[]): string {
  const titles = testTitles(checks);
  const tests = checks.map((c, i) => {
    const needs = [...new Set(Object.values(c.headers ?? {}).map(envName).filter((n): n is string => !!n))];
    const headers = Object.entries(c.headers ?? {}).map(([k, v]) => { const n = envName(v); return `${js(k)}: ${n ? `process.env.${n}` : js(v)}`; });
    const opener = needs.length ? `test.skipIf(${needs.map((n) => `!process.env.${n}`).join(" || ")})` : "test";
    return [
      ...(c.failsToday ? ["// How this should behave once the bug is fixed. It failed when Tripwire wrote it."] : []),
      `${opener}(${js(titles[i])}, async () => {`,
      `  const r = await call(${js(c.method.toUpperCase())}, ${js(c.path)}, { ${headers.join(", ")} }${c.body !== undefined ? `, ${js(c.body)}` : ""});`,
      `  expect(r.status).toBe(${c.expectStatus});`,
      ...(c.expectBodyContains ?? []).map((t) => `  expect(r.text).toContain(${js(t)});`),
      ...(c.expectBodyLacks ?? []).map((t) => `  expect(r.text).not.toContain(${js(t)});`),
      "});",
    ].join("\n");
  });
  return `// Written by Tripwire QA from checks its agents ran. Run with: npm install && npm test
import { expect, test } from "vitest";

const BASE = (process.env.TRIPWIRE_BASE_URI || ${js(baseUri.replace(/\/$/, ""))}).replace(/\\/$/, "");

async function call(method, path, headers, body) {
  const res = await fetch(BASE + path, { method, headers, body, redirect: "manual" });
  return { status: res.status, text: await res.text() };
}

${tests.join("\n\n")}
`;
}

export const VITEST_PACKAGE = `${JSON.stringify({ name: "tripwire-api-checks", private: true, type: "module", scripts: { test: "vitest run" }, devDependencies: { vitest: VITEST_VERSION } }, null, 2)}\n`;

/** Writes the small npm project (once) and one test file under <runDir>/exports/vitest. Returns run-relative paths. */
export function writeVitest(runDir: string, name: string, baseUri: string, checks: ApiCheck[]) {
  const dir = join(runDir, "exports", "vitest");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, "package.json"))) writeFileSync(join(dir, "package.json"), VITEST_PACKAGE);
  const file = fileName(name);
  writeFileSync(join(dir, file), renderVitest(baseUri, checks));
  return { project: "exports/vitest", file: `exports/vitest/${file}` };
}

// ---------- Running the tests: REST Assured as a second opinion on API results ----------

export interface ApiTestResult { name: string; method: string; status: "passed" | "failed" | "skipped"; message?: string }
export interface ApiTestRun { ran: boolean; reason?: string; seconds: number; results: ApiTestResult[] }

const xml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#10;/g, " ").replace(/&#13;/g, "").replace(/&amp;/g, "&");
const short = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 300);

/** Surefire's report for one class, with each method's plain-words name read back from the Java file. */
export function readSurefire(projectDir: string, cls: string): ApiTestResult[] {
  const report = join(projectDir, "target", "surefire-reports", `TEST-${cls}.xml`);
  if (!existsSync(report)) return [];
  const names = new Map<string, string>();
  try {
    const java = readFileSync(join(projectDir, "src", "test", "java", `${cls}.java`), "utf8");
    for (const m of java.matchAll(/@DisplayName\((".*")\)\r?\n\s*void (\w+)\(/g)) { try { names.set(m[2], JSON.parse(m[1])); } catch { /* keep the method name */ } }
  } catch { /* no source: method names only */ }
  const out: ApiTestResult[] = [];
  for (const m of readFileSync(report, "utf8").matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const method = /\bname="([^"]*)"/.exec(m[1])?.[1] ?? "";
    const body = m[3] ?? "";
    const bad = /<(failure|error)\b(?:[^>]*?\bmessage="([^"]*)")?/.exec(body);
    const skip = /<skipped\b(?:[^>]*?\bmessage="([^"]*)")?/.exec(body);
    out.push({ name: names.get(method) ?? method, method, status: bad ? "failed" : skip ? "skipped" : "passed", ...(bad || skip ? { message: short(xml((bad ?? skip)![2] ?? "")) } : {}) });
  }
  return out;
}

// Only what Java and Maven need. Model keys and everything else in this process's environment stay out,
// so a generated test can never read one and send it to the target.
export const PASS_ENV = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "TEMP", "TMP", "TMPDIR", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramData", "LANG", "LC_ALL", "MAVEN_OPTS", "MAVEN_ARGS", "http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "no_proxy"];
let queue: Promise<unknown> = Promise.resolve();

export interface RunApiTestsInput {
  /** The Maven project: <run>/exports/rest-assured. */
  projectDir: string;
  /** One class to run. All classes when left out. */
  cls?: string;
  /** The address to test. The caller checks it against the allowlist first. */
  baseUri: string;
  tools?: Toolchain;
  /** Extra values the tests may read (the names a person chose to pass). Nothing else from the environment gets in. */
  env?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Runs generated REST Assured tests with Maven, one run at a time, and reads the results back. */
export function runRestAssured(o: RunApiTestsInput): Promise<ApiTestRun> {
  const next = queue.then(() => runOnce(o));
  queue = next.catch(() => undefined);
  return next;
}

async function runOnce(o: RunApiTestsInput): Promise<ApiTestRun> {
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 100) / 10;
  const tools = o.tools ?? toolchain();
  if (!canRunJava(tools)) return { ran: false, reason: "A Java development kit (8 or newer) and Maven are not both on this computer.", seconds: 0, results: [] };
  if (!existsSync(join(o.projectDir, "pom.xml"))) return { ran: false, reason: "No exported tests in this run.", seconds: 0, results: [] };
  if (o.signal?.aborted) return { ran: false, reason: "Stopped.", seconds: 0, results: [] };
  const classes = o.cls ? [o.cls] : readdirSync(join(o.projectDir, "src", "test", "java")).filter((f) => f.endsWith("Test.java")).map((f) => f.slice(0, -5));
  for (const c of classes) rmSync(join(o.projectDir, "target", "surefire-reports", `TEST-${c}.xml`), { force: true });
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  Object.assign(env, o.env ?? {}, { JAVA_HOME: tools.javaHome, TRIPWIRE_BASE_URI: o.baseUri.replace(/\/$/, "") });
  const line = `"${tools.mvn}" -B -q${o.cls ? ` -Dtest=${o.cls}` : ""} test`;
  const { code, text, why } = await new Promise<{ code: number | null; text: string; why?: string }>((done) => {
    const opts: SpawnOptionsWithoutStdio = { cwd: o.projectDir, shell: true, env: env as NodeJS.ProcessEnv, windowsHide: true, detached: !WIN };
    const child = spawn(line, opts);
    let text = "", why: string | undefined;
    const stop = (reason: string) => {
      why = reason;
      try { if (WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }); else process.kill(-child.pid!, "SIGKILL"); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => stop("It took too long and was stopped."), o.timeoutMs ?? 240_000);
    const onAbort = () => stop("Stopped.");
    o.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => { text += d; });
    child.stderr.on("data", (d) => { text += d; });
    const end = (code: number | null) => { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); done({ code, text, why }); };
    child.on("error", (e) => { text += String(e); end(1); });
    child.on("close", end);
  });
  if (why) return { ran: false, reason: why, seconds: secs(), results: [] };
  const results = classes.flatMap((c) => readSurefire(o.projectDir, c));
  if (!results.length) {
    const errs = text.split(/\r?\n/).filter((l) => /ERROR/.test(l) && !/^\[ERROR\]\s*$/.test(l)).slice(0, 4).map((l) => l.replace(/^\[ERROR\]\s*/, "")).join(" ");
    return { ran: false, reason: short(errs || `Maven ended with code ${code} and wrote no results.`), seconds: secs(), results: [] };
  }
  return { ran: true, seconds: secs(), results };
}

/**
 * Proves REST Assured really works here: writes a two-check project, runs it against a tiny local page
 * and expects one pass and one fail. The first time, Maven downloads REST Assured and JUnit from Maven Central.
 */
export async function restAssuredStatus(tools: Toolchain = toolchain()): Promise<{ ok: boolean; detail: string }> {
  if (!tools.java) return { ok: false, detail: "no Java development kit found (a kit with a compiler, version 8 or newer). Tests are written, not run here" };
  if (!canRunJava(tools)) return { ok: false, detail: `Java ${tools.java} found, Maven not found. Tests are written, not run here` };
  const dir = mkdtempSync(join(tmpdir(), "tw-ra-check-"));
  const server = createServer((req, res) => { res.writeHead(req.url === "/ok" ? 200 : 404, { "content-type": "text/plain" }); res.end("tripwire"); });
  try {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const out = writeRestAssured(dir, "Self check", base, [
      { name: "answers", method: "GET", path: "/ok", expectStatus: 200, expectBodyContains: ["tripwire"] },
      { name: "wrong on purpose", method: "GET", path: "/ok", expectStatus: 500 },
    ]);
    const r = await runRestAssured({ projectDir: join(dir, out.project), baseUri: base, tools });
    const status = (n: string) => r.results.find((x) => x.name === n)?.status;
    if (r.ran && status("answers") === "passed" && status("wrong on purpose") === "failed") return { ok: true, detail: `${REST_ASSURED_VERSION} with Java ${tools.java} and Maven (ran a sample test in ${r.seconds}s)` };
    return { ok: false, detail: `the sample test did not run: ${r.reason ?? "unexpected results"}` };
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Where the installed Vitest starts from, if it is installed. */
export function vitestBin(): string | undefined {
  try { const f = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs"); return existsSync(f) ? f : undefined; } catch { return undefined; }
}

export interface RunVitestInput {
  /** The npm project: <run>/exports/vitest. */
  projectDir: string;
  /** One test file in it. All files when left out. */
  file?: string;
  baseUri: string;
  /** Extra values the tests may read (the names a person chose to pass). Nothing else from the environment gets in. */
  env?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Runs generated Vitest tests with Tripwire's own pinned Vitest, one run at a time, and reads the results back. */
export function runVitest(o: RunVitestInput): Promise<ApiTestRun> {
  const next = queue.then(() => vitestOnce(o));
  queue = next.catch(() => undefined);
  return next;
}

async function vitestOnce(o: RunVitestInput): Promise<ApiTestRun> {
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 100) / 10;
  const bin = vitestBin();
  if (!bin) return { ran: false, reason: "Vitest is not installed with Tripwire: run pnpm install.", seconds: 0, results: [] };
  if (!existsSync(join(o.projectDir, "package.json"))) return { ran: false, reason: "No exported tests in this run.", seconds: 0, results: [] };
  if (o.signal?.aborted) return { ran: false, reason: "Stopped.", seconds: 0, results: [] };
  const tmp = mkdtempSync(join(tmpdir(), "tw-vitest-"));
  const report = join(tmp, "results.json");
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  Object.assign(env, o.env ?? {}, { TRIPWIRE_BASE_URI: o.baseUri.replace(/\/$/, ""), CI: "1", NO_COLOR: "1" });
  try {
    const { code, text, why } = await new Promise<{ code: number | null; text: string; why?: string }>((done) => {
      const child = spawn(process.execPath, [bin, "run", "--root", o.projectDir, "--reporter=json", `--outputFile=${report}`, ...(o.file ? [o.file] : [])], { cwd: o.projectDir, env: env as NodeJS.ProcessEnv, windowsHide: true, detached: !WIN });
      let text = "", why: string | undefined;
      const stop = (reason: string) => {
        why = reason;
        try { if (WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }); else process.kill(-child.pid!, "SIGKILL"); } catch { /* already gone */ }
      };
      const timer = setTimeout(() => stop("It took too long and was stopped."), o.timeoutMs ?? 120_000);
      const onAbort = () => stop("Stopped.");
      o.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (d) => { text += d; });
      child.stderr.on("data", (d) => { text += d; });
      const end = (code: number | null) => { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); done({ code, text, why }); };
      child.on("error", (e) => { text += String(e); end(1); });
      child.on("close", end);
    });
    if (why) return { ran: false, reason: why, seconds: secs(), results: [] };
    let doc: { testResults?: { message?: string; assertionResults?: { title: string; status: string; failureMessages?: string[] }[] }[] } | undefined;
    try { doc = JSON.parse(readFileSync(report, "utf8")); } catch { /* no report written */ }
    const results: ApiTestResult[] = (doc?.testResults ?? []).flatMap((f) => (f.assertionResults ?? []).map((a) => {
      const status = a.status === "passed" ? "passed" as const : a.status === "failed" ? "failed" as const : "skipped" as const;
      const message = status === "failed" ? short((a.failureMessages ?? []).join(" ").split("\n")[0]) : undefined;
      return { name: a.title, method: a.title, status, ...(message ? { message } : {}) };
    }));
    if (!results.length) {
      const broken = (doc?.testResults ?? []).map((f) => f.message).filter(Boolean).join(" ");
      return { ran: false, reason: short(broken || text.split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 3).join(" ") || `Vitest ended with code ${code} and wrote no results.`), seconds: secs(), results: [] };
    }
    return { ran: true, seconds: secs(), results };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Proves Vitest really works here: a two-check project against a tiny local page, expecting one pass and one fail. */
export async function vitestStatus(): Promise<{ ok: boolean; detail: string }> {
  if (!vitestBin()) return { ok: false, detail: "not installed: run pnpm install. Tests are written, not run here" };
  const dir = mkdtempSync(join(tmpdir(), "tw-vt-check-"));
  const server = createServer((req, res) => { res.writeHead(req.url === "/ok" ? 200 : 404, { "content-type": "text/plain" }); res.end("tripwire"); });
  try {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const out = writeVitest(dir, "Self check", base, [
      { name: "answers", method: "GET", path: "/ok", expectStatus: 200, expectBodyContains: ["tripwire"] },
      { name: "wrong on purpose", method: "GET", path: "/ok", expectStatus: 500 },
    ]);
    const r = await runVitest({ projectDir: join(dir, out.project), baseUri: base });
    const status = (n: string) => r.results.find((x) => x.name === n)?.status;
    if (r.ran && status("answers") === "passed" && status("wrong on purpose") === "failed") return { ok: true, detail: `${VITEST_VERSION} (ran a sample test in ${r.seconds}s)` };
    return { ok: false, detail: `the sample test did not run: ${r.reason ?? "unexpected results"}` };
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What Tripwire's client saw against what the second runner saw, check by check. */
export function compareApiRun(checks: Pick<ApiCheck, "name" | "failsToday">[], run: ApiTestRun, engine: "REST Assured" | "Vitest" = "REST Assured") {
  const names = engine === "Vitest" ? testTitles(checks) : methodNames(checks);
  const rows = checks.map((c, i) => {
    const r = run.results.find((x) => x.method === names[i]);
    const expected = c.failsToday ? "failed" : "passed";
    const agrees = r && r.status !== "skipped" ? r.status === expected : undefined;
    return { name: c.name, tripwire: expected, restAssured: r?.status ?? "not run", agrees, ...(r?.message ? { message: r.message } : {}) };
  });
  const agree = rows.filter((r) => r.agrees === true).length;
  const disagree = rows.filter((r) => r.agrees === false);
  const skipped = rows.filter((r) => r.agrees === undefined).length;
  const verdict = disagree.length
    ? `${engine} disagrees on ${disagree.length} of ${rows.length}: ${disagree.map((d) => `"${d.name}" (you said it ${d.tripwire === "passed" ? "passes" : "fails"} today, ${engine} ${d.restAssured})`).join("; ")}. Run those again with api.request. If the two engines still differ, record the result as needs_review, not confirmed and not a pass.`
    : agree ? `${engine} saw the same as you on ${agree} check${agree === 1 ? "" : "s"}${skipped ? ` (${skipped} skipped: they need a value from the environment)` : ""}. Say so in your finding.`
    : "No check could be compared: each one needs a value from the environment, so the second run skipped it.";
  return { agree, disagree: disagree.length, skipped, rows, verdict };
}

export const engineTools = [
  defineTool({
    name: "verify.exportApiTests",
    description: "Hand API checks you already ran with api.request to the developers as runnable tests: REST Assured (Java, 'mvn test') or Vitest (JavaScript, 'npm test'). The format follows the project's language unless you set it. Only export what you saw happen: each check states the status and body text for behaviour that holds today, or (with failsToday: true) for how a bug should behave once fixed. The tests are also run once when they can be (Vitest always; REST Assured when Java and Maven are on this computer), and the result says whether that run saw the same as you. Secrets never go in the file: write ${ENV_NAME} as the header value (those checks are skipped in the run here).",
    schema: z.object({
      name: z.string().describe("a short name for the group, e.g. 'Booking access'"),
      checks: z.array(ApiCheckSchema).min(1).max(20),
      format: z.enum(["rest-assured", "vitest"]).optional().describe("leave out to follow the project: REST Assured for Java, Vitest otherwise"),
    }),
    run: async (i, ctx) => {
      const bad = i.checks.find((c) => !c.path.startsWith("/") || c.path.startsWith("//"));
      if (bad) throw new Error(`"${bad.path}" must be a path on the target, starting with one /`);
      const base = ctx.cfg.targets[0].url;
      const format = i.format ?? (detectStack(ctx.cfg.repo).includes("java") ? "rest-assured" : "vitest");
      if (format === "vitest") {
        const v = writeVitest(ctx.runDir, i.name, base, i.checks);
        const wrote = { ...v, format: "Vitest", tests: i.checks.length };
        const where = ctx.guard.url(base);
        if (where === "production") return { ...wrote, note: "Written, not run: generated tests never run against production. Mention the file in your finding so the developer can run it." };
        if (!vitestBin()) return { ...wrote, note: "Written, not run. Mention the file in your finding so the developer can run it with npm install && npm test." };
        for (let k = 0; k < i.checks.length; k++) await ctx.rate.take(base, ctx.guard.ratePerSecond(where), ctx.kill.signal);
        const ran = await runVitest({ projectDir: join(ctx.runDir, v.project), file: fileName(i.name), baseUri: base, signal: ctx.kill.signal });
        if (!ran.ran) return { ...wrote, note: `Written. Vitest could not run here: ${ran.reason} Mention the file in your finding.` };
        const c = compareApiRun(i.checks, ran, "Vitest");
        return { ...wrote, secondRun: { engine: "Vitest", seconds: ran.seconds, agree: c.agree, disagree: c.disagree, skipped: c.skipped, checks: c.rows }, verdict: c.verdict };
      }
      const out = writeRestAssured(ctx.runDir, i.name, base, i.checks);
      const written = { ...out, format: "REST Assured", tests: i.checks.length };
      const env = ctx.guard.url(base);
      if (env === "production") return { ...written, note: "Written, not run: generated tests never run against production. Mention the file in your finding so the developer can run it." };
      const tools = toolchain();
      if (!canRunJava(tools)) return { ...written, note: "Written, not run: Java and Maven are not both on this computer. Mention the file in your finding so the developer can run it." };
      // The run sends one request per check, so take that many turns from the run's rate limit first.
      for (let k = 0; k < i.checks.length; k++) await ctx.rate.take(base, ctx.guard.ratePerSecond(env), ctx.kill.signal);
      const run = await runRestAssured({ projectDir: join(ctx.runDir, out.project), cls: className(i.name), baseUri: base, tools, signal: ctx.kill.signal });
      if (!run.ran) return { ...written, note: `Written. REST Assured could not run here: ${run.reason} Mention the file in your finding.` };
      const cmp = compareApiRun(i.checks, run);
      return { ...written, secondEngine: { engine: "REST Assured", seconds: run.seconds, agree: cmp.agree, disagree: cmp.disagree, skipped: cmp.skipped, checks: cmp.rows }, verdict: cmp.verdict };
    },
  }),
];
