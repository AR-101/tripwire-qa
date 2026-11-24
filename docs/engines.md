# Testing engines

Tripwire uses three open-source testing engines. Code picks which one does which job, from your project's files and what is installed. Models never choose an engine, so the same project always gets the same answer.

| Engine | Job | When it is used |
|---|---|---|
| [Playwright](https://playwright.dev/) | Drives the browser for every agent. Records video and traces. | Always |
| [Selenium WebDriver](https://www.selenium.dev/) | Replays key results in a second, separate browser driver. | App mode, staging and preview targets, when Chrome can start |
| [REST Assured](https://rest-assured.io/) | Runs API checks a second time as Java tests, and is the form they are handed to developers in. | When Java and Maven are on the computer; always written for Java projects |

See what is ready on your computer and what was picked for this project:

```bash
pnpm tripwire engines
```

## Why a second engine

One tool agreeing with itself twice proves less than two different tools agreeing once. Playwright and Selenium are separate projects that drive the browser in different ways, so a result both of them see is not a quirk of one tool.

Agents get a tool called `verify.secondEngine`. It takes a short journey (go here, click this, type that, expect this text) and replays it in Chrome through Selenium, in a fresh signed-out browser.

- **Bugs.** Before the Reviewer confirms a Critical or High bug that shows in the browser, it replays the steps in the second engine and says in the review whether both agree.
- **Passes.** When the Smoke, Regression or End to end agent sees a critical flow pass, it replays that flow once before calling it passed. A green result gets a second look too.
- **Disagreement.** If the two engines disagree and the steps were right, the result depends on the engine. It goes on the board as `needs_review`, never as confirmed and never as a pass.

A replay of a six-step journey takes about two seconds.

## The same safety rules

- Every address the second engine opens is checked against your allowlist first, and all of its traffic leaves through Tripwire's network guard, the same as the main browser.
- It never runs on a production target. Selenium cannot filter requests by method, so it cannot hold the read-only rules there.
- Stop quits its browser along with everything else.
- Selenium's usage statistics are turned off.

Selenium finds the driver that matches your installed Chrome. The first time, its helper (Selenium Manager) downloads that driver from Google. Run `pnpm tripwire engines` once after installing so that happens before your first run, not during it.

Turn the second engine off in `tripwire.config.ts`:

```ts
export default defineConfig({
  // ...
  secondEngine: false,
});
```

## REST Assured handover

When `repo` in your config points at a Java project (a `pom.xml` or `build.gradle` at the top), the API and Reviewer agents write the API checks they ran as REST Assured tests with `verify.exportApiTests`. You get a small Maven project in the run folder:

```
tripwire-runs/<run>/exports/rest-assured/
  pom.xml
  src/test/java/BookingAccessTest.java
```

Run it with `mvn test`. The address under test comes from `TRIPWIRE_BASE_URI`, with the target Tripwire tested as the default.

Secrets never go in the files. A header that needs a cookie or token is written as `System.getenv("NAME")`, so you set it in your shell or CI. A check whose value is not set is skipped, not failed.

A check written for a bug describes how the API should behave once the bug is fixed, so it fails until then. The file says so above the test.

## REST Assured as a second opinion on API results

When a Java development kit (8 or newer) and Maven are on the computer, Tripwire also runs the exported tests once, straight after writing them, and compares the two engines check by check:

- The agent says what it saw with Tripwire's own client: this holds today, or this fails today.
- REST Assured, a separate HTTP engine, sends the same requests and reports pass or fail.
- If they agree, the finding says so. If they disagree, the agent runs the request again, and a result the two engines still disagree on goes on the board as `needs_review`.

A run of a few checks takes about 10 to 15 seconds, most of it Java starting.

The same safety rules hold:

- The tests can only call the first target in your config, which is checked against the allowlist first. Paths must start with one `/`, and redirects are not followed, so a request cannot leave the target.
- They never run against a production target.
- Each check takes a turn from the run's rate limit before the tests start.
- The Java process gets a short list of system variables and nothing else. Model keys, your `.env` and the rest of your shell stay out, so a generated test cannot read a secret and send it anywhere. That also means checks that need a cookie or token are skipped inside a run.
- Stop ends the Java process along with everything else.

Run a finished run's tests yourself, with the values they need passed by name:

```bash
pnpm tripwire engines test <runId> --env USER_B_COOKIE
```

It exits 1 when a test fails or nothing could run.

### Finding Java and Maven

Tripwire looks, in order, and changes nothing on your computer:

| | Looked for in |
|---|---|
| Java kit (needs the compiler, `javac`) | `TRIPWIRE_JAVA_HOME`, `JAVA_HOME`, `javac` on the PATH, then the usual install folders (newest wins) |
| Maven | `TRIPWIRE_MAVEN_HOME`, `MAVEN_HOME`, `mvn` on the PATH, then `~/.tripwire/tools/apache-maven-*` |

To install Maven without touching the PATH, unpack the binary zip from [maven.apache.org](https://maven.apache.org/download.cgi) into `~/.tripwire/tools/`. Then run `pnpm tripwire engines`: it runs one sample test to prove the whole chain works. The first time, Maven downloads REST Assured and JUnit from Maven Central (about a minute), so do it at setup, not during a run.

## Limits

- **Claude Code mode has no second engine yet.** Its sub-agents drive one shared Playwright browser. They repeat the steps a second time there instead.
- **The second engine uses Chrome only.** Firefox and WebKit are covered by Playwright through the Cross browser agent.
- **Selenium finds elements with its own small finder**, written separately from Playwright's. It covers roles, labels, text, placeholders, test ids and CSS. An unusual custom control it cannot find shows up as a disagreement, which a person then looks at.
- **Without Java and Maven the tests are written, not run.** `pnpm tripwire engines` says which one is missing.
- **REST Assured checks status codes and body text.** It does not compare full response bodies or timings.
- **Checks that need a sign-in are skipped inside a run**, because secrets are kept away from the Java process. Run them yourself with `tripwire engines test --env NAME`.
