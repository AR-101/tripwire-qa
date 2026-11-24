# Testing engines

Tripwire uses three open-source testing engines. Code picks which one does which job, from your project's files and what is installed. Models never choose an engine, so the same project always gets the same answer.

| Engine | Job | When it is used |
|---|---|---|
| [Playwright](https://playwright.dev/) | Drives the browser for every agent. Records video and traces. | Always |
| [Selenium WebDriver](https://www.selenium.dev/) | Replays key results in a second, separate browser driver. | App mode, staging and preview targets, when Chrome can start |
| [REST Assured](https://rest-assured.io/) | The form API checks are handed to developers in: runnable Java tests. | When your project is Java, or when you ask for Java tests |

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

Secrets never go in the files. A header that needs a cookie or token is written as `System.getenv("NAME")`, so you set it in your shell or CI.

Tripwire writes these tests. It does not run them: API calls during a run always go through Tripwire's own client, so the allowlist, rate limit and production rules apply to every request.

## Limits

- **Claude Code mode has no second engine yet.** Its sub-agents drive one shared Playwright browser. They repeat the steps a second time there instead.
- **The second engine uses Chrome only.** Firefox and WebKit are covered by Playwright through the Cross browser agent.
- **Selenium finds elements with its own small finder**, written separately from Playwright's. It covers roles, labels, text, placeholders, test ids and CSS. An unusual custom control it cannot find shows up as a disagreement, which a person then looks at.
- **The generated Java is not compiled by Tripwire.** If your computer has Java and Maven, run `mvn test` in the export folder to check it.
