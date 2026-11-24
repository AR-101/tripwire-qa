// The engine picker and the REST Assured handover: plain code, no browser, no Java.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectStack, pickEngines, renderRestAssured, writeRestAssured, REST_ASSURED_VERSION } from "../src/index.ts";

test("engines: the stack is read from the files at the top of the repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-stack-"));
  assert.deepEqual(detectStack(dir), []);
  writeFileSync(join(dir, "pom.xml"), "<project/>");
  writeFileSync(join(dir, "package.json"), "{}");
  assert.deepEqual(detectStack(dir), ["java", "node"]);
  assert.deepEqual(detectStack(join(dir, "missing")), []);
  assert.deepEqual(detectStack(undefined), []);
});

test("engines: browser checks use Playwright, with Selenium as the second opinion when it can run", () => {
  const on = pickEngines({ check: "ui", stack: [], selenium: true, env: "staging" });
  assert.equal(on.primary, "Playwright");
  assert.equal(on.second, "Selenium WebDriver");
  assert.equal(pickEngines({ check: "ui", stack: [], selenium: false }).second, undefined);
  const prod = pickEngines({ check: "ui", stack: [], selenium: true, env: "production" });
  assert.equal(prod.second, undefined, "never on production");
  assert.match(prod.why.join(" "), /Production/);
});

test("engines: API checks are handed over as REST Assured only for Java projects", () => {
  const java = pickEngines({ check: "api", stack: ["java"], selenium: true, tools: { java: 17, maven: true, javaHome: "/jdk", mvn: "/mvn" } });
  assert.equal(java.primary, "Tripwire HTTP client");
  assert.equal(java.handover, "REST Assured");
  assert.doesNotMatch(java.why.join(" "), /not run here/);
  assert.equal(java.second, "REST Assured", "with Java and Maven here, exported checks are run too");
  const noMaven = pickEngines({ check: "api", stack: ["java"], selenium: true, tools: { java: 8, maven: false } });
  assert.match(noMaven.why.join(" "), /written but not run here/);
  assert.equal(noMaven.second, undefined);
  assert.equal(pickEngines({ check: "api", stack: ["node"], selenium: true }).handover, undefined);
  // The same input always gives the same answer.
  assert.deepEqual(pickEngines({ check: "api", stack: ["java"], selenium: true }), pickEngines({ check: "api", stack: ["java"], selenium: true }));
});

test("engines: REST Assured tests are valid-looking Java, escape text and never hold a secret", () => {
  const src = renderRestAssured("booking access", "http://127.0.0.1:4100/", [
    { name: "Another user cannot read my booking", method: "get", path: "/api/bookings/1001", headers: { Cookie: "${USER_B_COOKIE}", Accept: "application/json" }, expectStatus: 403, expectBodyLacks: ["card ending"] },
    { name: "Bad \"quoted\" body is refused", method: "POST", path: "/api/bookings", body: "{\"court\": \"2\"}\n", expectStatus: 400, expectBodyContains: ["error"] },
    { name: "Another user cannot read my booking", method: "GET", path: "/api/bookings/1002", expectStatus: 403 },
  ]);
  assert.match(src, /^class BookingAccessTest \{/m);
  assert.match(src, /RestAssured\.baseURI = base != null && !base\.isEmpty\(\) \? base : "http:\/\/127\.0\.0\.1:4100";/);
  assert.match(src, /\.header\("Cookie", System\.getenv\("USER_B_COOKIE"\)\)/);
  assert.match(src, /\.request\("GET", "\/api\/bookings\/1001"\)/);
  assert.match(src, /\.statusCode\(403\)\n\s+\.body\(not\(containsString\("card ending"\)\)\);/);
  assert.match(src, /\.body\("\{\\"court\\": \\"2\\"\}\\n"\)/);
  assert.match(src, /@DisplayName\("Bad \\"quoted\\" body is refused"\)/);
  // Two checks with the same name still get two different method names.
  assert.match(src, /void anotherUserCannotReadMyBooking\(\)/);
  assert.match(src, /void anotherUserCannotReadMyBooking_\(\)/);
  assert.equal((src.match(/@Test/g) ?? []).length, 3);
  // Redirects are not followed, and a check that needs a value from the environment is skipped without it.
  assert.equal((src.match(/\.redirects\(\)\.follow\(false\)/g) ?? []).length, 3);
  assert.match(src, /assumeTrue\(System\.getenv\("USER_B_COOKIE"\) != null, "Set USER_B_COOKIE to run this check"\);/);
  assert.match(src, /import static org\.junit\.jupiter\.api\.Assumptions\.assumeTrue;/);
});

test("engines: the handover is a Maven project in the run folder", () => {
  const run = mkdtempSync(join(tmpdir(), "tw-export-"));
  const out = writeRestAssured(run, "Login", "http://127.0.0.1:4100", [{ name: "Login page answers", method: "GET", path: "/login", expectStatus: 200 }]);
  assert.equal(out.file, "exports/rest-assured/src/test/java/LoginTest.java");
  assert.ok(existsSync(join(run, out.file)));
  const pom = readFileSync(join(run, out.project, "pom.xml"), "utf8");
  assert.match(pom, new RegExp(`<artifactId>rest-assured</artifactId><version>${REST_ASSURED_VERSION.replace(/\./g, "\\.")}</version>`));
  assert.match(pom, /junit-jupiter/);
});
