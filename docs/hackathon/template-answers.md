# Draft answers for the submission portal

Draft text for each part of the DevFest AI Kasthiram submission, grouped the way the judges score it. The
portal's own field names were not available when this was written: paste each block into the field that asks
for it and trim to the portal's length limits. Numbers marked **[fill in]** come from the Gemini run on the
demo app recorded for the video.

---

## Project name

Tripwire QA

## One-line summary

An AI QA team, run by Gemini, that tests a web app the way a manual tester would, proves every bug it finds,
checks Sinhala and Tamil pages like a native speaker, and ends every run with the hours of hand testing it
saved.

## Track

Future of Work

## The problem (who and what)

Most software in Sri Lanka is tested by hand. A QA tester at a small company or agency opens every page, clicks
every button, fills every form, writes each bug up with screenshots and steps, then does it all again before
the next release. A small dev team with no tester at all skips most of it and finds the bugs in production.

Two things make it worse here:

- **Sinhala and Tamil versions are rarely tested.** The team often has no one who reads all three languages,
  so English left on buttons, broken fonts, cut-off text and machine translations that mean the wrong thing
  ship unnoticed. A sports "court" translated as a law court is a real example of what slips through.
- **Testing time is the first thing cut** when a deadline moves, so releases go out on hope.

## Our solution

Tripwire QA is a team of AI agents, not a single bot. A Lead agent plans the test, then hands work to
specialist testers: smoke, functional, forms, end-to-end, accessibility, API, performance, security hygiene,
exploratory, and a new **Sinhala and Tamil tester**. They use the app through a real browser, write down what
breaks and attach proof: screenshots, a short video clip, steps to reproduce, and a Fix Guide that tells the
developer where to look.

A serious bug has to survive a **challenge round** before it counts. A Skeptic attacks it, a Defender answers
with fresh evidence, the Reviewer re-runs it, and now a **video witness**: Gemini watches the bug's video clip
and says whether it really shows the bug and at which second. Code, not a model, applies the rubric and
computes the verdict.

Every report ends with **Time saved**: the checks the run actually did, priced at how long a tester takes for
each by hand (from a written table anyone can read and edit), against how long Tripwire took and what it cost
on Gemini.

## How it helps the worker (impact)

- On the demo booking app, a full run did checks that would take a manual tester **[fill in, e.g. about
  14 hours]** by hand, in **[fill in, e.g. 7 minutes]**, for **[fill in] USD** of Gemini. (A previous full run on
  the same app measured 846 minutes of hand testing done in 7.4 minutes, 114 times faster.)
- The tester is not replaced: they get a ranked list of proven bugs to confirm and a report to hand to the
  developers, and spend their time on judgement instead of clicking.
- Small teams with no tester get a test pass on every release and every pull request.
- Sinhala and Tamil pages get checked on every run, by an agent that reads both scripts and the English
  original side by side.

## How we used Google AI (technical depth)

Gemini runs the whole team by default.

| Job | Model |
|---|---|
| Lead (plans, assigns, decides when to stop), Skeptic, Reviewer, Recon, Exploratory | Gemini 3.1 Pro |
| Testers and the report writer | Gemini 3.5 Flash |
| Video witness | Gemini 3.1 Pro |
| Sinhala and Tamil language judge | Gemini 3.1 Pro |

What only Gemini does well here:

- **Video understanding.** The video witness sends each serious bug's recorded clip straight to Gemini, which
  watches it and answers: does it show the bug, at which second, what it saw, and how sure it is. If Gemini says
  the clip contradicts the bug, the bug cannot be confirmed and goes back for review. The report links straight
  to that second of the clip.
- **Sinhala and Tamil.** The language judge gets the page text, the English original and a full-page
  screenshot. It reports untranslated text, wrong meanings, unnatural phrasing, the wrong language or script,
  and broken rendering, each with the exact text and a suggested fix. Code measures what can be measured
  (English strings, the wrong script, clipped boxes, fonts that failed to load) so Gemini's reading is checked
  against facts.
- **Long context and a strong/fast split.** Pro holds the whole app map and findings board while planning and
  judging; Flash runs many testers cheaply in parallel. The report's "Models at work" table shows which Gemini
  model did what, with calls, tokens and cost for each.
- **Gemini API or Vertex AI.** The same run can use an AI Studio key or a Google Cloud project through Vertex AI,
  so Google Cloud credits can pay for it. The report and the setup check say which one was used.

Built on the official Google Gen AI SDK for JavaScript.

## What is new (innovation)

- **A team with checks and balances, not one agent.** A cheap model tests, a strong model attacks, a reviewer
  re-runs, and code decides. No model can just say "confirmed".
- **A video witness in the loop.** As far as we know, no other QA tool has a model watch the recorded proof of
  each bug and veto it when the video does not show it.
- **Native-language testing for Sri Lanka.** A dedicated Sinhala and Tamil tester that catches what English-only
  test tools and English-speaking testers cannot.
- **Measured time saved, every run.** The number is computed from what the run did, with the per-check minutes
  in a plain file the team can change, not a marketing claim.

## Working prototype

- Runs end to end on the bundled demo booking app, which has planted bugs (including Sinhala and Tamil pages
  with planted language bugs) so judges can see what it finds.
- Two ways to run it: App mode (Tripwire's own command line and dashboard, on Gemini) and Claude Code mode.
- Public repository: **[fill in the link once the repo is public]**
- Demo video: **[fill in]**

## Responsible AI

- **Allowlist in code.** Agents can only open sites listed in the project's config; everything else is blocked
  before the request leaves.
- **Safe on production.** On a production target it never pays, deletes or sends, and API calls are read-only.
- **Kill switch and budget cap.** A run stops at once on request or when it reaches its cost limit.
- **Proof before a bug counts.** Every bug needs evidence, and serious ones must survive the challenge round and
  the video witness. Language findings that rest only on Gemini's reading go to a human translator to confirm.
- **Local data.** Runs, screenshots, clips and reports stay on the tester's computer. Only the site under test
  and Gemini are contacted.
- **Observe, never exploit.** Security problems are reported, not used.

## What is next

- Run it in CI on every pull request for Sri Lankan teams (already works on GitHub; add a Vertex AI setup guide).
- More local languages and right-to-left scripts, and a glossary per product so translations stay consistent.
- Let the team calibrate the hand-testing minutes from their own timesheets.
- Gemini Live voice: a tester talks to the Lead during a run ("check the payment page again on a phone").

## AI tools used to build it

See [ai-tools.md](ai-tools.md): Claude Code, Google Antigravity and Gemini.

## Team

AR (Abdurrahman), AR Designs, and Abdullah Ihthisham.
