# Portal answers (fitted to the form's limits)

Exact text for each field of the AI Kasthiram submission form, trimmed to its character limit.

## Project name (80)
Tripwire QA

## One-line pitch (140)
A QA team on Gemini that plugs into Claude Code or Cursor, tests what you built with AI like real users, and tells you exactly what to fix.

## Track
Future of Work

## The problem and who it affects (1500)
Anyone can now build an app with AI in a weekend. It looks good and it runs, but nobody has checked it. The coding agent that wrote it will say everything works, because it is marking its own work. Asking it to "take a look" in a browser is not testing: no smoke test, no regression, no security check, and nobody tries it the way a real user would.

This hits two groups:

1. Solo builders and small teams who ship with AI and have no tester. They don't know what to test, so bugs, exposed keys and broken flows reach customers.
2. Larger teams with many repos and fast releases, where a new feature quietly breaks an old one, and each kind of test means going to another tool or agent.

Sri Lanka adds another gap: Sinhala and Tamil versions are rarely tested at all. English left on buttons, fonts that never load, cut-off text and wrong translations ship unnoticed. A badminton "court" translated as a court of law is a real example. There is almost no QA tooling for these languages.

And real users are not all fast and on a laptop. A grandparent who doesn't know what an icon means, or someone on a slow phone, gets stuck where the builder never looked.

## Impact in your track (1000)
Anyone who builds with AI gets a full QA team inside the tool they already use. Instead of hoping, they get a ranked list of proven bugs, each with screenshots, a video clip, steps to repeat it and a fix written for their AI coding tool, so they can fix it without knowing testing.

Testers stop clicking and start judging: Tripwire does the repetitive pass and they confirm and decide. Larger teams get every pull request tested by only the agents the change needs, with old bugs kept apart from new ones.

On our demo booking app, a full run measured 846 minutes of hand testing done in 7.4 minutes, about 114 times faster, and every report ends with that number.

Sinhala and Tamil pages get checked on every run, so local-language users stop getting the broken version.

## What you built (2000)
Tripwire QA is a team of AI agents that tests a web app through a real browser, the way a QA team would, from inside the AI coding tool you already use.

How it works:

1. Install it in Claude Code with one line, or connect it to Cursor or any AI coding tool as an MCP connector. It also runs from the command line and a local dashboard.
2. Ask it to check your site. A Lead agent (Gemini 3.1 Pro) maps the app and plans the test, then hands work to testers on Gemini 3.5 Flash: smoke, functional, end-to-end, regression, forms, payments, accessibility, API, performance, security hygiene, exploratory, and a Sinhala and Tamil tester.
3. Testers act like real users. Each is dealt a persona that changes the real browser: a phone in a hurry, keyboard only, a slow connection, or a grandparent new to apps.
4. Every bug comes with proof: screenshots, a video clip, steps to repeat it and a fix guide. One click copies the bugs as a fix prompt for the coding tool.
5. Every serious bug must survive a challenge round: a Skeptic attacks it, a Defender answers, a Reviewer re-runs it, and Gemini watches the clip to confirm it shows the bug and at which second. Code, not a model, decides.
6. A security check reads the files AI tools trust and flags exposed keys, hidden instructions and over-broad permissions.
7. On pull requests it reads the diff, sends only the testers the change needs and posts PASS, WARN or FAIL. Playwright and Selenium both replay key results, so no result rests on one tool.

Safety is built in: agents only open allowlisted sites, never pay, delete or send on a live site, and stop on a kill switch or budget cap.

The repository includes a demo booking app with planted bugs, including Sinhala and Tamil pages, so judges can watch it find them.

## Google AI products used
Gemini API, Google AI Studio, Vertex AI

## How you use Google AI (1500)
Gemini runs the whole team by default, through the official Google Gen AI SDK.

Gemini 3.1 Pro: the Lead (plans, assigns, decides when to stop), the Skeptic and Reviewer in the challenge round, the video witness and the Sinhala/Tamil language judge. Chosen for long context: it holds the whole app map and findings board while planning and judging.

Gemini 3.5 Flash: the testers and report writer. Fast and cheap, so many testers run in parallel.

Video understanding: each serious bug's recorded clip goes straight to Gemini, which answers: does it show the bug, at which second, what it saw, how sure it is. If the clip contradicts the bug, it can't be confirmed. Only a multimodal model can do this.

Sinhala and Tamil: the judge gets the page text, the English original and a full-page screenshot, and reports untranslated text, wrong meanings, wrong script and broken rendering, each with a suggested fix. Code measures what can be measured (English strings, wrong script, clipped text, failed fonts) so Gemini's reading is checked against facts.

AI Studio key or Vertex AI: the same run works with either, so Google Cloud credits can pay for it. Every report has a "Models at work" table with calls, tokens and cost per Gemini model.

## Architecture (1500)
- Interface: a Claude Code plugin, an MCP connector for any AI coding tool, a command line and a local web dashboard. All start the same run.
- Orchestrator (Node.js, TypeScript): starts the Lead, hands out work, keeps the findings board, enforces the allowlist, budget cap and kill switch.
- Agents: Lead, Recon, specialist testers dealt user personas, Skeptic, Defender, Reviewer, video witness and report writer. Each is a Gemini call with its own playbook and tools.
- Browser: Playwright drives a real Chromium, recording screenshots, video clips, console and network logs as evidence. Selenium replays key bugs as a second driver.
- Tools the agents call: open page, click, type, check accessibility, check language, check API, read the page map.
- Verdict engine: plain code applies the severity rubric to the challenge-round results. No model can mark a bug confirmed on its own.
- Gemini layer: one adapter for the Gemini API (AI Studio key) or Vertex AI, with per-model cost tracking.
- Storage: runs, evidence and reports are saved locally as files. Only the site under test and Gemini are contacted.
- Output: an HTML and PDF report with proven bugs, fix guides, a fix prompt for coding tools, video links at the exact second, and Time saved.

## Other tools and services
Node.js, Runs locally, TypeScript, Playwright, Google Antigravity

## What makes it different (1000)
Today builders either trust the AI that wrote their code, ask it to glance at the site, or stitch together separate tools for each kind of test.

Tripwire is different in five ways:

1. A second opinion. A different AI team checks the work, instead of the agent that wrote it marking its own homework.
2. A full QA team in one place, inside your coding tool: every kind of test, Playwright and Selenium, one report.
3. No proof, no bug. Serious bugs must survive a challenge round and a Gemini video witness, and code sets the verdict.
4. It tests like your real users, from a phone in a hurry to a grandparent new to apps.
5. Sinhala and Tamil testing for Sri Lanka, where English-only tools and testers miss what matters.

## What works today (1000)
Works end to end on the bundled demo booking app on Gemini: planning, testing in a real browser, the challenge round, the video witness and the report with fix guides and Time saved. It installs in Claude Code with one line and works as an MCP connector for other AI coding tools. The security check, pull request testing, tester personas, the Sinhala and Tamil tester (five planted language bugs on the demo pages), the allowlist, budget cap and kill switch all work.

Newest: the Grandparent persona is added and loads, but has not yet been run against the demo app.

Still limited: the Sinhala and Tamil judge has been tested mainly on our demo pages. Hand-testing minutes per check are our estimates, in a file anyone can change. Login-protected apps need test accounts set up first.

## Risks and safeguards (1000)
- Wrong bugs: a model can be wrong. Every bug needs evidence, serious ones must survive the challenge round and the video witness, and code, not a model, sets the verdict.
- Wrong translations: language findings that rest only on Gemini's reading are marked for a human translator to confirm.
- Harm to live sites: agents can only open allowlisted sites. On production they never pay, delete or send, and API calls are read-only.
- Runaway cost: a budget cap stops the run, and a kill switch stops it at once.
- Privacy: runs, screenshots, clips and reports stay on the tester's computer. Only the site under test and Gemini are contacted. Use test accounts, not real customer data.
- Security: problems are observed and reported, never exploited.
- Jobs: it is built to take the repetitive clicking off testers, who stay in charge of judgement and sign-off.

## What's next (1000)
- Copy protection: make a site harder to clone from its link, and easy to trace when it is.
- AI code fingerprint: estimate which AI tool wrote a piece of code.
- Compare fixes from several AI models and keep the best one.
- Test on real Sinhala and Tamil sites with native speakers, with a per-product glossary.
- A hosted version, so builders can push a project and get a report without installing anything.

## Bonus
Gemini credits claimed: Yes. Built with Google Antigravity: Yes (screenshot in this folder).

## AI tools used to build it (1000)
- Claude Code (Anthropic): main coding assistant for the orchestrator, agents, tools and tests.
- Google Antigravity with Gemini: built the Sinhala and Tamil demo pages and their planted language bugs, and checked them in its browser (screenshot provided).
- Gemini (Google AI Studio and Vertex AI): powers Tripwire itself, as the model behind every agent.
- ElevenLabs: narration for the demo video.
All AI-written code was reviewed and tested by the team before it was committed.
