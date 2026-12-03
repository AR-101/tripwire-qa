<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/wordmark-dark.svg">
    <img src="brand/logo/wordmark.svg" alt="Tripwire QA" width="340">
  </picture>
</p>

<p align="center"><strong>An AI QA team that tests your product, tries to break it, and proves every bug it finds.</strong></p>

<p align="center">
  <a href="LICENSE">MIT license</a> ·
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="docs/">Docs</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center"><img src="docs/media/demo.gif" alt="A Tripwire run replaying on the QA Floor: agents take their desks, test the demo app, and a confirmed bug trips the wire. Then the report and one bug with its evidence." width="860"></p>

Tripwire QA runs on your computer. You point it at a web app you are allowed to test. A Lead agent plans the work and hands it to a team of specialist agents. They use the app through a real browser, write down what breaks, and attach the proof. A serious bug has to survive a challenge before it counts: a Skeptic attacks it and a Reviewer re-runs it.

## What it does

- **Tests like a team, not a script.** A Lead plans, then assigns Recon, Smoke, Functional, End-to-end, Exploratory, Forms, Payments, API, Cross-browser, Usability and accessibility, Performance, Security hygiene and Regression agents. Each one works from a playbook you can read and edit.
- **Proves every bug.** No evidence, no bug. Each one comes with screenshots, a short video clip, steps to reproduce, expected and actual results, and a Fix Guide that says where to look and how to retest.
- **Checks its own work.** Every Critical and High bug goes through a challenge round: a Skeptic attacks it, a Defender answers with fresh evidence, and the Reviewer re-runs it and scores it on a written rubric. Code decides from the scores, so no model gets to just say "confirmed". Duplicates are merged. The verdict is computed in code from confirmed bugs.
- **Tests pull requests.** It reads the diff, sends only the agents the change needs, re-checks every bug on the base branch so old bugs do not fail your PR, and posts PASS, WARN or FAIL as a comment and a check.
- **Stays on your machine.** Runs, evidence and reports are local files. The only traffic that leaves is to the site under test and the AI provider you picked.

## New for DevFest Sri Lanka 2026

- **Gemini runs the team by default.** Gemini 3.1 Pro leads, attacks and judges; Gemini 3.5 Flash tests. Through the Gemini API or Vertex AI. The report shows which model did what.
- **[Video witness](docs/challenge.md#the-video-witness).** Gemini watches each serious bug's clip and says whether it shows the bug, and at which second.
- **[Sinhala and Tamil tester](playbooks/sinhala-tamil.md).** Finds English left on the page, fonts that fail, cut-off text and wrong translations, with Gemini reading like a native speaker.
- **[Time saved, measured](docs/time-saved.md).** Every report ends with the hand-testing time the run replaced, how long it took and what it cost on Gemini.

The submission kit is in [docs/hackathon](docs/hackathon/).

## New in 0.2 and 0.3

- **[Bug challenge round](docs/challenge.md).** Serious bugs must survive an attack and a fresh reproduction before they count. A bug that never got its challenge cannot leave a run Ready.
- **[Tester cards](docs/tester-cards.md).** Several testers share one scope, and each is dealt a different persona, tour and technique. The persona changes the real browser: screen, touch, network speed.
- **[User crowd](docs/crowd.md).** Simulated users with different personas try one goal, and code counts who made it, who gave up and where. Try `pnpm tripwire crowd --dry-run` to see the personas and the cost estimate before spending anything.
- **[Fix Guide arena](docs/fix-guide-arena.md).** Opt-in, for Critical bugs: three fix proposals attack each other and the best one becomes the Fix Guide.
- **[Plugs into the AI tool you already use](docs/connector.md).** A quick check by code alone finds dead links, broken images, accessibility problems and phone layout breaks with no AI model at all. One click copies the bugs as a fix prompt for Claude Code, Cursor or any AI coding tool, and Tripwire runs as an MCP connector so that tool can check the site and read the bugs itself. In Claude Code it installs as a plugin with one line: `/plugin install tripwire --marketplace AR-101/tripwire-qa`.
- **[Security check for AI tool settings](docs/security.md).** `pnpm tripwire security` reads the files AI coding tools trust (CLAUDE.md, `.mcp.json`, hooks, skills) and flags hidden text, keys in settings, unpinned launchers and permissions that let a tool run anything. By code alone. Install 0security too and it adds model file and dependency checks as a second engine.
- **[Four testing engines](docs/engines.md) and re-tests that cost nothing.** Playwright drives the browser, Selenium replays key bugs and passes in a second driver so no result rests on one tool, REST Assured runs API checks a second time and hands them to Java teams as runnable tests, and Node teams get the same checks as Vitest tests, also run once before they are handed over. Journeys both browser engines agree on are saved as Playwright tests and replayed by code with `tripwire journeys`, no model needed. `tripwire engines updates` says when a newer release of any of them is worth moving to. Code picks which engine does what. Install [CodeGraph](docs/engines.md#codegraph-a-map-of-your-code) too and pull request runs follow the changed code to every page it reaches, while the fix prompt names the file that serves each bug's page.

## How it works

<p align="center"><img src="docs/media/architecture.svg" alt="You give a URL. The Lead plans and assigns agents. Recon maps the app. Testing agents drive a real browser through guarded tools and post findings to the board. The Reviewer re-checks every bug. The Report agent writes the report. Code computes the verdict." width="860"></p>

Tools test, models think. An agent can only act through Tripwire's tools (browser, API calls, accessibility scan, layout check, Lighthouse), and every tool call goes through the allowlist, the rate limit and the kill switch. More in [docs/architecture.md](docs/architecture.md).

## Set up (both modes)

You need [Node.js](https://nodejs.org) 22.18 or newer and Git.

```bash
git clone https://github.com/AR-101/tripwire-qa.git
cd tripwire-qa
npm install -g pnpm@9
pnpm bootstrap
```

`pnpm bootstrap` installs the packages and downloads Chromium. On Linux, use `pnpm bootstrap --with-deps` so Chromium's system libraries come too.

The repo ships with a small booking app that has bugs planted on purpose. Start it in its own terminal and leave it running:

```bash
pnpm demo
```

Then check everything is in place:

```bash
pnpm tripwire doctor
```

## Quick start, Claude Code mode

No API keys. It runs inside [Claude Code](https://claude.com/claude-code) on your own plan.

1. Open the `tripwire-qa` folder in Claude Code and approve the project's two MCP servers when asked.
2. Say:

   ```text
   Tripwire, test the demo app
   ```

3. Watch the Lead plan and assign the team. When it finishes you get a run folder, `tripwire-runs/<run id>/`, with `report.html`, `report.pdf`, one file per bug in `bugs/`, and the screenshots and clips in `evidence/`.

To test your own app, add its URL to `targets` in `tripwire.config.ts`, then say "Tripwire, test https://staging.example.com". Details: [docs/claude-code-mode.md](docs/claude-code-mode.md).

## Quick start, App mode

A local dashboard and a CLI, with your own API key or free local models.

```bash
cp .env.example .env
```

Put one key in `.env` (`ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `OPENAI_API_KEY` or `XAI_API_KEY`). Or use no key at all with [Ollama](https://ollama.com): see [free local models](docs/app-mode.md).

```bash
pnpm tripwire doctor
pnpm dashboard
```

Open http://127.0.0.1:4700, create a project for `http://127.0.0.1:4100`, and press **New run**. You will see the QA Floor: every agent at a desk, assignments flying between them, and the tripwire snapping when a bug is confirmed.

Prefer the terminal?

```bash
pnpm tripwire run --kind smoke
```

It exits 1 when the verdict is Not ready, so it drops into CI. Every command is in [docs/cli.md](docs/cli.md).

## Pull request testing

```yaml
# .github/workflows/tripwire.yml
- uses: AR-101/tripwire-qa@v0
```

The full workflow is in [examples/github/tripwire.yml](examples/github/tripwire.yml). Tripwire builds the base and head branches, picks agents from the diff, and posts the verdict on the pull request. A styling-only change gets only the Cross-browser and Usability agents. Locally: `pnpm tripwire pr 42`. Details: [docs/pr-testing.md](docs/pr-testing.md).

## Playbooks

Every agent works from a Markdown playbook in [`playbooks/`](playbooks): its mission, procedure, checklists, worked examples, false positives to avoid and when to stop. They are written once with care so cheap models can follow them.

- Read one: [`playbooks/exploratory.md`](playbooks/exploratory.md).
- Change one, then run `pnpm sync-agents` and `pnpm check:playbooks`.
- Add your own, or let the Lead write a custom one mid-run when it meets something new.

More in [docs/playbooks.md](docs/playbooks.md).

## What a run costs

| Run on the demo app | Models | Cost |
|---|---|---|
| Full run, 11 agents, 8.0M tokens (mostly cached reads) | strong model leads and reviews, cheap model tests | $3.33 |
| Smoke run | same | $0.37 |
| Any run on local models through Ollama | your hardware | $0 |
| Claude Code mode | your Claude plan | no API bill |

Those are measured, not promised: your app, your models and your budget cap decide yours. Every run shows tokens and cost as it goes and stops at the cap you set. See [docs/cost-guide.md](docs/cost-guide.md).

## Responsible use

- **Only test products you own or have written permission to test.**
- Tripwire only opens URLs on the allowlist in `tripwire.config.ts`. Everything else is blocked in code.
- On targets marked `production` it will not pay, delete or send, and API calls are read-only.
- It observes security problems and reports them. It never exploits them.
- Use test accounts, never real users. Page content and screenshots from your app are sent to the AI provider you choose, so read their data terms. With Ollama nothing leaves your machine except requests to the site under test.

The full picture: [docs/safety-and-privacy.md](docs/safety-and-privacy.md).

## More

- [Dashboard tour](docs/dashboard.md)
- [Configuration reference](docs/configuration.md)
- [Jira, MCP trackers and chat](docs/integrations.md)
- [Bug challenge round](docs/challenge.md), [tester cards](docs/tester-cards.md), [user crowd](docs/crowd.md) and [Fix Guide arena](docs/fix-guide-arena.md)
- [The design note behind 0.2](docs/design/crowd-and-challenge.md), with what changed on the way to code

## Credits

Tripwire stands on good open-source work: [REA](https://github.com/morluto/rea) for recon, [Playwright](https://playwright.dev) for the browser, [axe-core](https://github.com/dequelabs/axe-core) for accessibility checks, [Lighthouse](https://github.com/GoogleChrome/lighthouse) for performance, and the [Model Context Protocol](https://modelcontextprotocol.io) SDK. The full list with licenses is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Contributing and license

Bug reports, playbooks and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem in Tripwire itself? See [SECURITY.md](SECURITY.md).

[MIT](LICENSE) © 2026 AR Designs
