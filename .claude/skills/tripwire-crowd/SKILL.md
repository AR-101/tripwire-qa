---
name: tripwire-crowd
description: Run a Tripwire user crowd, where several simulated users with different personas each try one goal on a web app and Tripwire counts who made it. Use when the user says "Tripwire, run a crowd", "simulate users", "would real users get through checkout", "run 5 users through sign-up", or asks how many users reach a goal. Not for finding bugs (use tripwire-run) or pull requests (use tripwire-pr).
---

# Tripwire crowd (you run the users, Tripwire counts)

A crowd is not a bug hunt. Several simulated users, each a different persona,
try **one goal** the way that person would. What they do, where they stop and
why is the data. Tripwire deals the personas and does all the counting. You
never use the product yourself and you never decide an outcome.

## 1. Start
1. Read `tripwire.config.ts`. Pick the target (the user's URL or the first
   target) and the goal (the user's words, or a goal named under
   `crowd.goals`, which brings milestones Tripwire can check).
2. If the target is local and `pnpm -s tripwire http GET <url>` fails, start
   it with `config.local.start` in the background and wait until it answers.
3. Run `pnpm -s tripwire crowd new --users <n> --goal "<goal>"` (add
   `--seed <n>` to repeat an earlier crowd). Default is 5 users. They run one
   at a time in this mode (a few minutes each), so ask before going above 8. It prints the run folder,
   the start URL and one entry per user: `id`, `persona`, `who`, `patience`,
   `viewport`, `keyboardOnly`.

## 2. Run the users, one at a time
In this mode every sub-agent drives the **same browser**. Two users at once
would click over each other and share one login, and the count would mean
nothing. So spawn one `tripwire-crowd-user` sub-agent, wait for its reply,
then spawn the next. Never two in one message.

Give every one the **same goal and start URL, word for word**, and its own:
- `id` (for example `user-3`) and the run folder
- persona: the `persona` name and the `who` text, unchanged
- `patience`: the number of browser actions it has
- `viewport`: it resizes the browser to this first (`browser_resize`)
- `keyboardOnly`: if true, keyboard only
- the test account to use, if the goal needs one (give different users
  different accounts when there are several)

Tell each: "You are a simulated user, not a tester. Follow
`playbooks/crowd-user.md`. Before anything else, close the browser
(`browser_close`) so you start signed out with no pages left over from the
user before you. When you finish, give up or run out of patience,
save one screenshot to `<run folder>/evidence/<id>-end.png`, then run
`pnpm -s tripwire crowd record --as <id> --file <json file>` with what
happened, close the browser again, and reply with one line."

Do not add hints about the product, the route or likely problems. A hint to
one user makes the crowd useless.

## 3. Count and report
1. When every user has replied, run `pnpm -s tripwire crowd finish`. It
   counts the outcomes, checks the address milestones against the pages each
   user reported, writes `crowd.json` and builds `report.html` and
   `report.pdf`. A place where three or more users stopped goes on the board
   as `needs_review`.
2. A user whose sub-agent never recorded a result is counted as an error. If
   that happens, say so; do not re-run just that user with a hint.
3. Reply to the user with: how many reached the goal, the funnel if there is
   one, where users stopped (page and how many), one or two of the users'
   own reasons marked as their words, and the report path. Say that a crowd
   this size is a signal, not a statistic.

## Limits in this mode
- Users run one after another, so a crowd takes a few minutes per user and
  never tests what happens when two people act at the same moment.
- A persona's screen size is applied by the sub-agent. Touch, locale and
  network speed are only applied in App mode (`pnpm tripwire crowd`).
- Milestones that check page text are not checked here; address milestones
  are. The report says which.
- For a before and after comparison of a change, run the crowd twice with the
  same `--seed`, once per build, then `pnpm -s tripwire crowd compare <base
  run> <head run>`.
