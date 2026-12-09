# DevFest AI Kasthiram 2026: what to build

Team Tripwire (AR + Abdullah Ihthisham). Teams lock Sat 5 Dec 23:59. Submit by Thu 10 Dec 23:59.
Challenge page: https://hack.devfest.lk/challenge/

## Rules that matter

- At least one Google AI product (Gemini API, AI Studio, Vertex AI, Gemma, ADK) must be at the core.
- Demo video of 3 minutes or less. Code in a public repository (tripwire-qa is private today).
- List every AI tool used to build it (Claude Code, Antigravity, Gemini).
- One submission, one track. No pitch deck: the portal template is what is scored.

## Track: Future of Work

Judges want productivity gains you can show (time or steps saved, busywork automated) for a specific kind of
worker, visible in the demo. Our worker: QA testers and small dev teams in Sri Lanka who test by hand.

## Scoring

| Part | Weight | What it needs from us |
|---|---|---|
| Impact and fit | 25% | A measured time saving for a QA tester, shown in the demo |
| Google AI and technical depth | 25% | Gemini doing the real work, using things only Gemini does well |
| Innovation | 20% | What's new beyond a test script or a single AI agent |
| Working prototype | 15% | End to end in the video, public repo |
| Responsible AI and next | 5% | Allowlist, kill switch, local data, proof before a bug counts |
| Presentation | 10% | Clear submission and video |
| Bonus | +5 each | Gemini credits claimed (dashboard, once a day 1 to 7 Dec, needs 2 members); built partly in Google Antigravity (screenshot) |

## Build list (in order)

1. **Gemini runs the whole team.** Gemini is the default for every agent: Pro for Lead, Skeptic and Reviewer,
   Flash for testers. The run report and `tripwire doctor` say which Gemini model did what.
2. **Video witness.** Gemini watches each serious bug's recorded clip and says whether the clip really shows the
   bug, with the second it happens. It joins the challenge round as one more check before a bug counts.
3. **Sinhala and Tamil tester.** A new agent that switches a site to Sinhala or Tamil and finds untranslated text,
   broken or missing Sinhala/Tamil fonts, text cut off by the layout, and wrong or unnatural translations, with
   Gemini judging the language. Add a Sinhala/Tamil page to the demo app with planted bugs.
4. **Time saved, measured.** Every report ends with: bugs found, how long a tester would take by hand
   (from a written estimate per check), how long Tripwire took, and what it cost on Gemini.
5. **Submission kit.** Architecture diagram, the template answers, a 3-minute demo script, and the repo made public.

## What AR does

- Get Abdullah to accept the invite before Sat 5 Dec (code 5AF9RX).
- Claim the Gemini credits on the dashboard each day until 7 Dec, and screenshot it.
- Get a Gemini API key from AI Studio and put it in Tripwire's `.env` as `GEMINI_API_KEY`.
- Install Google Antigravity and do some of the build in it, with a screenshot.
- Decide when to make the repo public, record the video and submit.
