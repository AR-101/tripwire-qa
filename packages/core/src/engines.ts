// Which testing engine does which job. Tripwire drives browsers with Playwright and calls
// APIs with its own HTTP client. Two more open-source engines back those up:
//   - Selenium WebDriver replays a journey in a second, independent browser driver.
//   - REST Assured (Java) is the form API checks are handed over in, as runnable tests.
// The picker below is plain code, so the same project always gets the same answer, and
// every choice comes with its reason. Models never choose an engine.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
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

export interface Toolchain { java?: number; maven: boolean }

/** Java's major version and whether Maven is on the PATH (no downloads, two quick commands). */
export function toolchain(): Toolchain {
  // One command string, so Windows finds mvn.cmd through the shell without the args-with-shell warning.
  const run = (line: string) => { try { const r = spawnSync(line, { encoding: "utf8", timeout: 15_000, shell: true }); return r.status === 0 ? `${r.stdout}
${r.stderr}` : ""; } catch { return ""; } };
  const v = /version "(\d+)(?:\.(\d+))?/.exec(run("java -version"));
  const java = v ? (v[1] === "1" ? Number(v[2]) : Number(v[1])) : undefined;
  return { java, maven: /Apache Maven/.test(run("mvn -v")) };
}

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
  else why.push(`The project is ${i.stack.length ? i.stack.join(" and ") : "not linked to a repository"}; REST Assured tests are still written on request, for teams that test their API from Java.`);
  if (pick.handover && i.tools && !(i.tools.java && i.tools.java >= 8 && i.tools.maven)) why.push("Java and Maven are not both on this computer, so the REST Assured tests are written but not run here.");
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
});
export type ApiCheck = z.infer<typeof ApiCheckSchema>;

export const REST_ASSURED_VERSION = "5.5.7";
const javaString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t")}"`;
/** "${NAME}" in a header value becomes System.getenv("NAME"), so no secret is ever written to the file. */
const headerValue = (v: string) => { const m = /^\$\{([A-Z0-9_]+)\}$/.exec(v.trim()); return m ? `System.getenv("${m[1]}")` : javaString(v); };
const methodName = (s: string, i: number) => { const w = s.replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean); const n = w.map((x, k) => (k ? x[0].toUpperCase() + x.slice(1) : x.toLowerCase())).join(""); return /^[a-z]/.test(n) ? n.slice(0, 80) : `check${i + 1}`; };
export const className = (s: string) => { const n = s.replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1)).join(""); return `${/^[A-Z]/.test(n) ? n.slice(0, 60) : `Api${n.slice(0, 57)}`}Test`; };

/** One JUnit 5 class of REST Assured tests. The base address comes from TRIPWIRE_BASE_URI, with the tested target as the default. */
export function renderRestAssured(name: string, baseUri: string, checks: ApiCheck[]): string {
  const cls = className(name);
  const seen = new Set<string>();
  const tests = checks.map((c, i) => {
    let m = methodName(c.name, i);
    while (seen.has(m)) m += "_";
    seen.add(m);
    const given = [
      ...Object.entries(c.headers ?? {}).map(([k, v]) => `            .header(${javaString(k)}, ${headerValue(v)})`),
      ...(c.body !== undefined ? [`            .body(${javaString(c.body)})`] : []),
    ];
    const then = [
      `            .statusCode(${c.expectStatus})`,
      ...(c.expectBodyContains ?? []).map((t) => `            .body(containsString(${javaString(t)}))`),
      ...(c.expectBodyLacks ?? []).map((t) => `            .body(not(containsString(${javaString(t)})))`),
    ];
    return [
      "    @Test",
      `    @DisplayName(${javaString(c.name)})`,
      `    void ${m}() {`,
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
    <dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.14.4</version><scope>test</scope></dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-surefire-plugin</artifactId><version>3.5.5</version></plugin>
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

export const engineTools = [
  defineTool({
    name: "verify.exportApiTests",
    description: "Hand API checks you already ran with api.request to the developers as REST Assured (Java) tests they can run with 'mvn test'. Only export what you saw happen: each check states the status and body text you observed for the behaviour that should hold once fixed, or holds today. Secrets never go in the file: write ${ENV_NAME} as the header value.",
    schema: z.object({
      name: z.string().describe("a short name for the group, e.g. 'Booking access'"),
      checks: z.array(ApiCheckSchema).min(1).max(20),
    }),
    run: async (i, ctx) => {
      const bad = i.checks.find((c) => !c.path.startsWith("/"));
      if (bad) throw new Error(`"${bad.path}" must be a path on the target, starting with /`);
      const base = ctx.cfg.targets[0].url;
      const out = writeRestAssured(ctx.runDir, i.name, base, i.checks);
      return { ...out, tests: i.checks.length, note: "Written, not run. Mention the file in your finding so the developer can run it." };
    },
  }),
];
