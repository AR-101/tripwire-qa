# Testing engines

Tripwire uses four open-source testing engines. Code picks which one does which job, from your project's files and what is installed. Models never choose an engine, so the same project always gets the same answer. Two optional helpers you install yourself add more: [0security](security.md#0security-as-a-second-engine) for security, and [CodeGraph](#codegraph-a-map-of-your-code) for a map of your code.

| Engine | Job | When it is used |
|---|---|---|
| [Playwright](https://playwright.dev/) | Drives the browser for every agent. Records video and traces. | Always |
| [Selenium WebDriver](https://www.selenium.dev/) | Replays key results in a second, separate browser driver. | App mode, staging and preview targets, when Chrome can start |
| [REST Assured](https://rest-assured.io/) | Runs API checks a second time as Java tests, and is the form they are handed to developers in. | When Java and Maven are on the computer; always written for Java projects |
| [Vitest](https://vitest.dev/) | Runs API checks a second time as JavaScript tests, and is the form they are handed to developers in. | When your project is not Java |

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

## Saved journeys: re-test without a model

A journey both engines agree on is worth keeping. When an agent gives its second-engine check a name, Tripwire saves it in the run folder twice:

```
tripwire-runs/<run>/exports/
  journeys/sign-in-and-reach-the-account-page.json    the journey as data
  playwright/sign-in-and-reach-the-account-page.spec.mjs   the same journey as a Playwright test
  playwright/package.json, playwright.config.mjs
```

- **The Playwright test** is for your developers: `npm install && npx playwright install chromium && npm test`. It is ordinary Playwright with no Tripwire in it.
- **The data file** is for Tripwire: it replays the journey in the browser by code alone.

```bash
pnpm tripwire journeys <runId>      # one run's journeys
pnpm tripwire journeys --all        # every saved journey, the newest copy of each
```

```
still works          Sign in and reach the account page  (1.9s)
broke                Book a court and pay  (8.2s)
                     step 6: "Booking confirmed" is not on the page
bug still there      A wrong password still opens the account address  (2.1s)
```

The dashboard shows the same journeys under **Saved tests**, in a section called Instant checks: each card has the steps in plain words, the last result, and a Replay button. When a step was found another way, the card says so and offers "Save the new way".

No model is used, so it costs nothing and gives the same answer every time. There are two kinds of journey:

| Kind | Saved by | A replay that passes means | A replay that fails means |
|---|---|---|---|
| Flow | Smoke, Regression, End to end | still works | broke |
| Bug | Reviewer | the bug is still there | the bug no longer shows: check the fix |

Passwords are never written to these files. The data file keeps `{{account.user.password}}` and Tripwire fills it from your test accounts at replay time; the Playwright test reads `TRIPWIRE_ACCOUNT_USER_PASSWORD` from the environment and is skipped without it.

### Repairs change how an element is found, never what is expected

Pages get redesigned: a button is renamed, a label changes. When a journey is saved, Tripwire also records a few other ways to find each element it used (its id, its test id, its label, its text), keeping only the ones that find that exact element.

On a replay, if the recorded way no longer finds the element, Tripwire tries the others. If exactly one element matches, the journey carries on and the report says so:

```
still works          Sign in and reach the account page  (6.3s)
                     step 3 was found another way: css "#go" instead of role "button" name "Sign in"
```

`pnpm tripwire journeys --repair` saves that new way into the journey and its Playwright test.

That is all a repair can do. It cannot change the text a journey expects, the address it expects, what is typed, or the order of steps: the code that applies repairs only accepts a way of finding an element that was recorded when the journey was saved. A check that edits its own expectations to pass would make a broken app look healthy, so a failed expectation is always reported as `broke`.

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

It runs whichever exports the run has, Vitest and REST Assured. It exits 1 when a test fails or nothing could run.

### Finding Java and Maven

Tripwire looks, in order, and changes nothing on your computer:

| | Looked for in |
|---|---|
| Java kit (needs the compiler, `javac`) | `TRIPWIRE_JAVA_HOME`, `JAVA_HOME`, `javac` on the PATH, then the usual install folders (newest wins) |
| Maven | `TRIPWIRE_MAVEN_HOME`, `MAVEN_HOME`, `mvn` on the PATH, then `~/.tripwire/tools/apache-maven-*` |

To install Maven without touching the PATH, unpack the binary zip from [maven.apache.org](https://maven.apache.org/download.cgi) into `~/.tripwire/tools/`. Then run `pnpm tripwire engines`: it runs one sample test to prove the whole chain works. The first time, Maven downloads REST Assured and JUnit from Maven Central (about a minute), so do it at setup, not during a run.

## Vitest handover

When `repo` points at a Node project, the same API checks are written as Vitest tests instead of Java:

```
tripwire-runs/<run>/exports/vitest/
  package.json
  booking-access.test.mjs
```

Run it with `npm install && npm test`. The rules are the same as the Java form: the address comes from `TRIPWIRE_BASE_URI`, redirects are not followed, secrets are read from the environment, a check whose value is not set is skipped, and a check written for a bug fails until the bug is fixed.

An agent can ask for either form with `format: "vitest"` or `format: "rest-assured"`. Without it, Java projects get REST Assured and everything else gets Vitest.

Tripwire also runs the file once with its own pinned Vitest, straight after writing it, and compares the result with what the agent said it saw, the same way as REST Assured below. It takes about a second. The same safety rules hold: first target only, never production, no keys or shell variables in the test process, and Stop ends it.

## CodeGraph: a map of your code

Tripwire tests from the outside, so on its own it knows your pages, not your source files. [CodeGraph](https://github.com/colbymchenry/codegraph) (MIT) keeps a map of a project's code on your computer: which function calls which, and which page address runs which code. When your project has that map, Tripwire uses it in two places:

- **Pull requests.** Tripwire follows the changed code back through everything that calls it, to the pages and endpoints that use it. Those pages go to the Change Impact agent as facts to check, and any page the agent leaves out of the plan is added in code: pages to the Functional agent, endpoints to the API agent. A change can no longer skip a page it reaches just because a model missed it.
- **The fix prompt.** Each bug's page address is matched against the map, and the prompt lists the file and line that serve the page and the code it hands the request to. Your AI coding tool starts in the right file instead of searching for it.

`change-impact.md` in the run folder shows what the map found:

```
## Pages the change reaches (CodeGraph 1.6.2)

| Page or endpoint   | Served by        | Reached through          |
|--------------------|------------------|--------------------------|
| POST /api/cart/:id | src/server.ts:11 | addToCart ← applyDiscount |
| /checkout          | src/server.ts:10 | checkoutPage ← Cart       |
```

**Set it up** (once per project):
1. Install CodeGraph: `npm i -g @colbymchenry/codegraph@1.6.2`, or see its README for other ways.
2. In your project, run `codegraph init`. That makes the map in a `.codegraph/` folder. It asks how to keep the map fresh: git hooks, or "I'll run `codegraph sync` myself". Either works for Tripwire, which syncs the map before each pull request run. (`codegraph init --yes` takes the defaults, which install the git hooks.)
3. Run `pnpm tripwire engines`. It should say "CodeGraph ready" and name the map.

**How it is kept on a short leash:**
- Tripwire never downloads CodeGraph and never makes a map. It only uses one you made.
- It reads the map read-only, through the SQLite that is built into Node. No package is added to Tripwire.
- Before a pull request run it brings the map up to date with `codegraph sync`. That runs with usage reporting, the update check, the file watcher and prompt hooks switched off, and with no keys in its environment.
- No map, or a map Tripwire cannot read: everything works as it did before, and the run says why.

**What it can and cannot tell:**
- **It knows the routes CodeGraph knows.** Express, Next.js, Django, Flask, FastAPI, Laravel, Rails, Spring, NestJS, Vue, SvelteKit, Angular and more. A page your framework builds in a way CodeGraph does not follow is not on the list, so Change Impact still reads the diff.
- **Best on the head of the change.** The map is of the folder as it is checked out. In CI that is the head, and Tripwire uses the exact changed lines. Anywhere else it counts whole files and says that code only on the head is missing.
- **Pages are end points.** A page that only links to a changed page is not counted as changed. In Next.js every page's handler is called `Page`, and CodeGraph can tie a route to another page's `Page`; Tripwire ignores those mix-ups and ties each page to its own file. Tested on a CodeGraph 1.6.2 map of Tripwire's own dashboard (15 pages): a change to the shared runs table reached the four pages that show it, and a change to one page reached only that page.
- **It traces calls, not data.** A change to a value that is read from a database or a setting somewhere else does not show up as reaching a page.

`pnpm tripwire engines updates` watches CodeGraph's releases with the same 14-day wait as the other engines. Tripwire was tested with CodeGraph 1.6.2.

## Keeping the engines current

These engines release often. Tripwire pins exact versions so a run today and a run next month use the same tools, and gives you a command that says when a pin is worth moving:

```bash
pnpm tripwire engines updates
```

```
Engine              Pinned    Newest    Released      What to do
Playwright          1.65.0    1.65.1    10 days ago   wait: 1.65.1 came out 10 days ago. Wait until it is 14 days old, then update.
REST Assured        5.5.7     5.5.7     312 days ago  up to date: 6.3.0 also exists, but this pin is held: the 5 line still runs on Java 8; newer lines need Java 17.
Maven Surefire      3.5.5     3.6.1     32 days ago   update: 3.6.1 is ready to try. Change the pin in SUREFIRE_VERSION ...
```

- **It only reads.** It asks npm and Maven Central for version lists. Only package names are sent. Nothing is installed or changed.
- **Wait** means a newer release exists but is younger than 14 days (`--min-age` changes that). New releases sometimes get pulled or fixed in their first days, so Tripwire lets them settle.
- **Update** tells you which pin to change. Then run `pnpm test` and `pnpm tripwire engines`: the tests drive real Selenium and real Maven, so a release that breaks something shows up there.
- **Held** pins stay on a major version on purpose, and the reason is printed.
- **0security** is checked against its GitHub releases. You install it yourself, so "update" here means: download the new release, check it against its `checksums.txt`, and put it next to the old one. See [Security check](security.md).
- **CodeGraph** is checked against npm. You install it yourself too, so "update" means `npm i -g @colbymchenry/codegraph@<version>`, then `codegraph index` in each project so its map is rebuilt by the new version.
- On GitHub, `.github/dependabot.yml` opens a weekly pull request for the npm packages with the same 14-day wait, and CI runs the tests on it.

## Limits

- **Claude Code mode has no second engine yet.** Its sub-agents drive one shared Playwright browser. They repeat the steps a second time there instead.
- **Saved journeys cover what the journey steps can say:** go to, click, type, choose, press a key, and expect text or an address. Hovering, file uploads and drag and drop are not saved.
- **Journeys are saved in App mode only**, because saving needs the second engine.
- **The second engine uses Chrome only.** Firefox and WebKit are covered by Playwright through the Cross browser agent.
- **Selenium finds elements with its own small finder**, written separately from Playwright's. It covers roles, labels, text, placeholders, test ids and CSS. An unusual custom control it cannot find shows up as a disagreement, which a person then looks at.
- **Vitest is a weaker second opinion than REST Assured.** Its tests use the same built-in `fetch` as Tripwire's own client. A run proves the handed-over tests work and the result repeats; it is not a separate network stack agreeing.
- **Without Java and Maven the tests are written, not run.** `pnpm tripwire engines` says which one is missing.
- **REST Assured checks status codes and body text.** It does not compare full response bodies or timings.
- **Checks that need a sign-in are skipped inside a run**, because secrets are kept away from the Java process. Run them yourself with `tripwire engines test --env NAME`.
