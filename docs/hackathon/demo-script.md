# 3-minute demo video script

Target length 2:50, so there is room to spare under the 3-minute limit. One voice, screen recording, no slides.
The story is one Sri Lankan QA tester's afternoon. Numbers in **[brackets]** come from the real Gemini run you
record; do the run first, then read the numbers off the report.

## Before you record

1. Start the demo booking app and check its Sinhala and Tamil pages load.
2. Put the Gemini key (or the Vertex AI sign-in) in place and run the setup check: it should list the Gemini
   team, Pro for the Lead and reviewers, Flash for the testers.
3. Do one full run on the demo app and keep that report open in a tab. Recording a live run end to end is too
   long; record the start live, then cut to the finished report.
4. Have the AI tools screenshot (Antigravity) ready for the last scene.

## Script

| Time | On screen | Say |
|---|---|---|
| 0:00 to 0:15 | A tester's spreadsheet of test cases, a browser with the booking app. | "This is how most software in Sri Lanka is tested: by hand. A tester clicks through every page, writes up every bug, and does it again before every release. And the Sinhala and Tamil pages? Usually nobody checks them at all." |
| 0:15 to 0:30 | Title card: Tripwire QA, an AI QA team run by Gemini. | "Tripwire QA is a team of AI agents, run by Gemini, that does that testing for you, proves every bug it finds, and tells you how many hours it saved." |
| 0:30 to 0:50 | Terminal: start the run on the demo app. The setup check line showing Gemini 3.1 Pro for the Lead, Skeptic and Reviewer, Gemini 3.5 Flash for the testers. | "I give it one address. Gemini 3.1 Pro is the Lead: it plans the test and hands the work to testers running on Gemini 3.5 Flash, each with its own job: forms, payments, accessibility, and a new one, a Sinhala and Tamil tester." |
| 0:50 to 1:10 | Dashboard: agents at their desks, findings arriving on the board. | "They use the app in a real browser, like a person. Every bug comes with screenshots, a video clip, steps to reproduce and a fix guide for the developer." |
| 1:10 to 1:40 | Report: the Sinhala page bug cards. Show "Book now" left in English, the Tamil font that failed to load, and "court" translated as a law court with Gemini's suggested fix. | "Here is what an English-only tester would miss. The Sinhala page still says 'Book now' in English. The Tamil font never loads. And the word 'court' was translated as a court of law, on a site that books badminton courts. Gemini read the page like a native speaker and suggested the right word." |
| 1:40 to 2:10 | Report: a serious bug's card. The challenge result, then "Video witness: confirms, at 0:0X". Click "Jump to that moment" and the clip plays at that second. | "A serious bug has to survive a challenge before it counts. A Skeptic attacks it, the Reviewer re-runs it, and then Gemini watches the bug's video and says whether it really shows the bug, and at which second. If the video does not show it, the bug does not count." |
| 2:10 to 2:35 | Report: the Time saved section, the four numbers big on screen. | "Every report ends with what the run saved. This run did checks that would take a tester **[about 14 hours]** by hand. Tripwire took **[7 minutes]**, and it cost **[X dollars]** on Gemini. The minutes per check are in a plain file the team can change." |
| 2:35 to 2:50 | The architecture diagram, then the AI tools list with the Antigravity screenshot. Repo link on screen. | "Everything runs on your own computer, only on sites you allow, with a kill switch and a budget cap. We built it with Claude Code, Google Antigravity and Gemini. Tripwire QA: the tester keeps the judgement, Gemini does the clicking." |

## Tips

- Zoom the browser to 125 percent so the report text is readable on a phone.
- Cut every wait. The judges score the gain, not the loading spinners.
- Say the hours and the minutes slowly; that line is the one the Impact score rests on.
- Keep the final frame on the repo link for two seconds.
