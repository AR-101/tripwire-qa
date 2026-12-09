# Tripwire QA: demo video storyboard (v1)

**Length:** 2:45 (the limit is 3:00). **Format:** 1920x1080, 30 fps, captions burned in.
**Rule from the judges:** the video must show the real prototype in use. So about 60 percent of the running time is real Tripwire screen recording, styled up. The motion graphics frame it; they don't replace it.

## The look

| From your reference                    | What we take                                                                                                                                            | Where it goes                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Logo formation (pixel, green on black) | Big chunky green pixel blocks sweep in, collapse into the Tripwire mark, the wordmark types itself in a pixel font with one green character             | Open (0:00) and close (2:38)                                    |
| Story script style (Ari)               | Kinetic type: one or two words at a time, big, slammed in with a wobble, cut on the beat. Notification chaos for the problem                            | Problem hook (0:04 to 0:22)                                     |
| Video style (Mocha)                    | Real product screens floating on a clean background, a big glowing cursor, zoom-ins on the exact thing that matters, one accent word per line in colour | Every product scene                                             |
| With-myself footage (Helmar)           | You on camera, waist-up, with words animating beside you                                                                                                | Three short moments: intro, the "why it matters" beat, sign-off |

**Palette:** black `#0A0A0A`, Tripwire green `#12F07A` (close to your logo reference), white, one warning red `#FF4D4D` for bugs only.
**Type:** a pixel/mono font for the logo and labels (for example "Silkscreen" or "Press Start 2P" for the mark, "JetBrains Mono" for labels), a heavy grotesk for kinetic words ("Inter Tight Black" or "Clash Display").
**Sound:** one driving electronic track around 120 BPM, cut on the beat; small UI sounds (clicks, a "bzzt" when a bug is caught, a soft chime on "confirmed").

## Voice

Two options. My pick is A.

- **A. Your voice all the way through.** You on camera for three short moments, and your voice over the screen parts. Judges score presentation; a real founder's voice reads as real.
- **B. AI narrator (EmotiVoice) over the screens, you on camera only at the start and end.** Faster to redo lines, but two voices can feel stitched together.

## Scene by scene

| #   | Time      | Picture                                                                                                                                                                                                                               | Words (voice)                                                                                                                                                                                                                                                         | On-screen text                                      |
| --- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1   | 0:00–0:04 | **Logo formation.** Black. Green pixel blocks slide in from the edges, stack into the Tripwire mark, the wordmark types on. A green laser line ("the tripwire") draws across under it                                                 | (music hit, no voice)                                                                                                                                                                                                                                                 | TRIPWIRE QA                                         |
| 2   | 0:04–0:12 | **Problem, kinetic.** A tester at a desk (illustration or you, blurred). Bug-report bubbles pile in: "Button broken", "Payment failed", "Fix before Friday", "Sinhala page???"                                                        | "Another release. Another weekend clicking through every page by hand."                                                                                                                                                                                               | ANOTHER RELEASE. / BY HAND.                         |
| 3   | 0:12–0:22 | Words slam in one at a time on green and white                                                                                                                                                                                        | "Testing is slow. It's the first thing cut. And the Sinhala and Tamil pages? Nobody checks them at all."                                                                                                                                                              | SLOW. / CUT. / UNCHECKED.                           |
| 4   | 0:22–0:32 | **You on camera.** Words animate beside you                                                                                                                                                                                           | "I'm AR, and with Abdullah we built Tripwire QA: a whole QA team, run by Gemini."                                                                                                                                                                                     | A whole QA team. / _run by_ Gemini                  |
| 5   | 0:32–0:48 | **Real screen:** the terminal starts a run on the demo booking app; zoom on the line that shows the Gemini team. Then the dashboard with agent cards lighting up                                                                      | "Give it one address. Gemini 3.1 Pro leads: it maps the app and plans the test. Then it hands the work to testers on Gemini 3.5 Flash: forms, payments, accessibility, and a Sinhala and Tamil tester."                                                               | Gemini 3.1 Pro · Lead / Gemini 3.5 Flash · Testers  |
| 6   | 0:48–1:02 | **Real screen, Mocha style:** the browser the agents drive, floating, big cursor clicking through booking. Findings drop onto the board with a "bzzt"                                                                                 | "They use your app in a real browser, like a person would. Every bug comes with screenshots, a video clip, steps to repeat it and a fix guide for the developer."                                                                                                     | Real browser. / Real proof.                         |
| 7   | 1:02–1:30 | **The Sinhala and Tamil scene.** Split screen: the Sinhala page left, Tripwire's bug card right. Red boxes snap onto "Book now" still in English, the clipped heading, the missing Tamil font. Then zoom on "court" with Gemini's fix | "Here's what an English-only tester would miss. 'Book now' left in English. A Tamil font that never loads. And 'court' translated as a court of law, on a site that books badminton courts. Gemini reads the page like a native speaker and suggests the right word." | Missed by English-only testing. / court ≠ law court |
| 8   | 1:30–1:58 | **The challenge round.** A serious bug card. Three badges flip in turn: Skeptic ✕ → Defender ✓ → Reviewer ✓. Then "Video witness": the clip plays and a green marker lands on the exact second                                        | "A serious bug has to survive a challenge. A Skeptic attacks it, a Defender answers, a Reviewer re-runs it. Then Gemini watches the bug's video and says if it really shows the bug, and when. No proof, no bug."                                                     | NO PROOF. / NO BUG.                                 |
| 9   | 1:58–2:16 | **Time saved.** The report's numbers count up big, odometer style                                                                                                                                                                     | "Every run ends with what it saved. This one did [14 hours] of hand testing in [7 minutes], for [under a dollar] of Gemini."                                                                                                                                          | [14 hrs] → [7 min]                                  |
| 10  | 2:16–2:28 | **You on camera.**                                                                                                                                                                                                                    | "The tester isn't replaced. They stop clicking and start judging. And small teams with no tester finally get one."                                                                                                                                                    | Stop clicking. / Start judging.                     |
| 11  | 2:28–2:38 | **Trust + build.** The architecture diagram slides past; quick badges: allowlist, kill switch, budget cap, runs on your computer. Then the logos: Gemini, Vertex AI, Google Antigravity                                               | "It only touches sites you allow, with a kill switch and a budget cap. Built with Gemini, Vertex AI and Google Antigravity."                                                                                                                                          | Built with Gemini · Vertex AI · Antigravity         |
| 12  | 2:38–2:45 | **Logo formation reversed:** pixels burst out and re-form the mark. Repo link and team names                                                                                                                                          | "Tripwire QA. Your QA team, on Gemini."                                                                                                                                                                                                                               | TRIPWIRE QA / github link / AR · Abdullah Ihthisham |

About 330 words of voice: a calm, confident pace with room to breathe.

## What I need you to film

All on your phone, landscape, 4K or 1080p, at eye level, by a window or with a soft light in front of you, plain or bookshelf background. Record each line three times.

1. **Scene 4:** "I'm AR, and with Abdullah we built Tripwire QA: a whole QA team, run by Gemini." Leave space on your right for the animated words.
2. **Scene 10:** "The tester isn't replaced. They stop clicking and start judging. And small teams with no tester finally get one."
3. **Scene 12:** "Tripwire QA. Your QA team, on Gemini." Then smile and hold for 2 seconds.
4. _(Nice to have)_ 5 seconds of you typing at your laptop, filmed from the side, for scene 2.
5. _(Nice to have)_ Abdullah waving or nodding beside you, 3 seconds, for scene 4.
6. **If you choose voice A:** record the voice lines for scenes 2, 3, 5 to 9 and 11 on your phone in a quiet room, phone 20 cm from your mouth.

## What I build

- The logo formation and every kinetic-type scene, made in code (Remotion), so they're sharp and easy to change.
- The real screen recordings of Tripwire on the demo app, recorded on this PC, then framed, zoomed and given the big cursor.
- Music, sound effects, captions, the final edit and the export.

## Still needed before the final cut

- A full Gemini run on the demo app, so the numbers in brackets are real. This needs your Gemini key or Google Cloud sign-in.
- The public repo link for the end card.
