---
name: tripwire-report
description: Compile or re-render the Tripwire QA report for a finished run folder (report.md, bug files, bug clips, report.html, report.pdf, handoff pack). Use when the user says "make the report", "rebuild the Tripwire report", "export the bugs for the developer", or points at a tripwire-runs folder.
---

# Tripwire report

1. Find the run: the folder the user names, or `pnpm -s tripwire run current`.
2. Read `run.json`, `plan.md`, `coverage.md` and `pnpm -s tripwire board list`.
3. Spawn `tripwire-report` with the run folder. It follows `playbooks/report.md`
   and writes `report.md` (bugs referred to by board id, F-003) plus, for each
   confirmed bug, a `bugs/<id>.md` holding only its Likely cause and Fix guide.
4. Run `pnpm -s tripwire report <folder>`. It renders every bug file from the
   board (keeping the Fix guides), trims a short clip per bug from the session
   videos, and writes `report.html` and `report.pdf`. Add `--no-pdf` for a quick
   HTML-only pass.
5. Tell the user the verdict, counts by severity and the paths to `report.html`
   and `report.pdf`. For a developer handoff, run
   `pnpm -s tripwire pack <folder>`: one zip with the report, bug files, clips,
   session videos and Playwright traces. Traces record test-account logins, so
   offer `--no-traces` when the pack leaves the team.
