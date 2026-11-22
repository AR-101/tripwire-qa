# The user crowd

A crowd is a group of simulated users, each a different persona, all trying one goal on your real product. A phone in a hurry, a keyboard-only user, a first-timer: each behaves the way that person would, and each has only so much patience. Tripwire counts what happened in code: who reached the goal, who gave up, who got stuck, and where. This page covers goals and milestones, how to run a crowd, how outcomes are decided, comparing two builds, cost and limits.

## What it is, and what it is not

- It is **not a bug hunt**. There is no Lead, no testers and no challenge round. Crowd users file nothing.
- It answers one question: can people like these get this done?
- The numbers come from code. The model never writes them. What a user says about why it stopped is shown as its own words, labelled as opinion.

For finding bugs, use `tripwire run`. For giving testers different angles, see [tester cards](tester-cards.md). The crowd uses the same personas from `playbooks/cards.json`.

## Goals and milestones

A goal is what the users try to do, in plain words. Milestones are checkpoints Tripwire checks against the page itself, so "reached" is not just a user's claim.

```ts
// tripwire.config.ts
crowd: {
  users: 12,
  goals: [{
    name: "check out",
    start: "/",
    milestones: [
      { name: "Opened the cart", url: "^/cart" },
      { name: "Reached checkout", url: "^/checkout" },
      { name: "Order placed", text: "Order confirmed" },
    ],
  }],
},
```

| Field | Meaning |
|---|---|
| `crowd.users` | Default crowd size, 2 to 50 |
| `goals[].name` | The goal, in plain words |
| `goals[].start` | The path to start from. Default: the target's home page. |
| `milestones[].name` | What the report calls this step |
| `milestones[].url` | A regular expression tested against the path and query |
| `milestones[].text` | Text that must be on the page. Case does not matter. |

A milestone needs `url` or `text`. With both, both must match. **The last milestone means the goal was really reached.**

Which goal runs: `--goal "check out"` uses the goal with that name from `crowd.goals`, milestones and all. Any other words run as a goal with no milestones. With no `--goal` you get the first goal in `crowd.goals`, else the first of `criticalFlows`.

## Run it

```bash
pnpm tripwire crowd --users 8 --goal "check out"
```

| Option | Meaning |
|---|---|
| `--users N` | 2 to 50. Default: `crowd.users`, else 8. |
| `--goal G` | See above. |
| `--seed S` | The same seed deals the same personas in the same order. |
| `--target URL` | One of your targets. Default: the first. |
| `--base-url URL` | Run the same crowd on this build first, then compare. |
| `--budget N`, `--concurrency N` | The dollar cap, and users at once. |
| `--dry-run` | Print the personas and the estimate. Spend nothing. |
| `--allow-unpriced` | Run even when the model has no known price. |
| `--json` | Progress to stderr, one JSON result to stdout. |

Each user runs on the cheap model with its own browser, set up for its persona (see [what a persona changes](tester-cards.md)). It can open, go to, click, fill, select, press, scroll, hover and look at the page. It ends by saying "done" with what on the page shows it, or by giving up with a reason. If you have test accounts, they are shared out across the users.

As users finish, the terminal prints one line each: the user, its persona, its outcome and its last page. Ctrl+C stops every user and browser.

**In the dashboard**: New run has a **User crowd** run type with Users, Goal and Seed. The run page gets a **Crowd** tab (see [Dashboard](dashboard.md)).

**In Claude Code mode**: say "Tripwire, run a crowd of 5 through check out". The `tripwire-crowd` skill takes it from there. See the end of this page.

## How each outcome is decided

Code decides, in this order:

| Outcome | When |
|---|---|
| `reached` | Tripwire saw the last milestone on the page. If the goal has no milestones, the user's own "done" counts instead, and the report says so. |
| `out_of_budget` | The user spent its share of the budget, or the run's budget ran out. This is never counted as giving up. |
| `stuck` | The user said "done" but the last milestone never showed. The report marks it "said done, the page disagreed". Also: the user ran out of patience without saying anything. |
| `gave_up` | The user walked away and said why. |
| `stopped` | You stopped the run. |
| `error` | The user's agent failed. |

Patience is the persona's action budget: 18 for Phone in a hurry, 45 for Power user, 25 when a persona sets none.

## What the result holds

Everything is in `crowd.json` in the run folder and in the **User crowd** section of `report.html` and `report.pdf`:

- **Outcomes**: a count for each one. The run's headline is "N of M reached the goal".
- **Funnel**: how many users got to each milestone, in order.
- **Where users stopped**: the last page of everyone who gave up or got stuck, most common first, with screenshots. Number ids in a path are folded, so `/orders/1021` and `/orders/1022` count as one place, `/orders/:id`.
- **By persona**: how many of each persona made it.
- **Every user**: persona and device, outcome, steps used, last page, and what it said.

**Stuck points and the board.** When 3 or more users stop at the same place, Tripwire posts it to the findings board as `needs_review`, with their screenshots and their words. It is not a confirmed bug. It is a place worth a person's look.

## Base against head

Did a change make things better or worse for these users? Run the same crowd on both builds:

```bash
pnpm tripwire crowd --users 12 --seed 42 --base-url http://127.0.0.1:4111 --target http://127.0.0.1:4110
```

Both URLs must be targets in `tripwire.config.ts`. The base build runs first, then the head build, with the same seed, so user-3 is the same persona on both sides. The head run's report gets a "Before and after this change" part: the counts, who made it before and not now, who makes it now and did not before, and a row per persona.

Already have two crowd runs? Compare them:

```bash
pnpm tripwire crowd compare 2026-11-22T10-15-30 2026-11-22T10-41-02
```

Two warnings to take seriously. Under 10 users a side, the comparison says a difference of one or two users can be chance. And if the two crowds came from different seeds, they are not the same users, and the comparison says so.

## Read the result honestly

- A crowd this size is a **signal, not a statistic**. "3 of 8 gave up at checkout" tells you where to look. It does not tell you 37.5% of your customers will leave.
- Trust the counted columns: outcomes, milestones, last pages. Tripwire took them from what the browser did.
- Treat the users' words as **opinion, not evidence**. They are a model's account of why it stopped. Useful for ideas, not for proof.
- Simulated users are not your users. A stuck point is a reason to test with real people, or to send testers at that page.

## Cost and the estimate

The estimate prints before anything is spent. With `--dry-run` that is all that happens:

```text
Crowd: 5 users, goal "book a court and pay" (3 milestones), seed 3, model anthropic:claude-haiku-5-5.
Estimate: 5 agents, about 106 model calls, about $0.08 to $0.30. An estimate from typical call sizes. The budget cap is what actually stops a run.
  user-1  Returning customer
  user-2  Slow connection
  user-3  Phone in a hurry
  user-4  Keyboard-only user
  user-5  Tablet visitor
```

It is a range, not a promise. The budget cap is the real limit: `--budget`, else `budgetUsd`, else 5. Each user also has its own share of the cap, so one lost user cannot spend the crowd's money.

**Unpriced models are refused.** If Tripwire has no price for the cheap model, the dollar cap could not stop the crowd, so it will not start. Pick a priced model, or pass `--allow-unpriced` and watch the token count. Local models cost $0 and take a while. `--base-url` runs two crowds, so it costs about twice as much.

## Claude Code mode

The session runs the users as sub-agents. Tripwire still deals the personas and does all the counting.

```bash
pnpm -s tripwire crowd new --users 5 --goal "check out"     # deals personas, prints each user
pnpm -s tripwire crowd record --as user-1 --file user-1.json
pnpm -s tripwire crowd finish                               # counts, writes crowd.json and the report
```

Each `tripwire-crowd-user` sub-agent follows [`playbooks/crowd-user.md`](../playbooks/crowd-user.md) and records one result:

```json
{ "ended": "gave_up", "text": "The pay button did nothing twice, so I left.",
  "urls": ["http://127.0.0.1:4100/", "http://127.0.0.1:4100/checkout"],
  "steps": 12, "evidence": ["evidence/user-1-end.png"] }
```

`ended` is `done`, `gave_up` or `out_of_patience`. `urls` is every page the user was on, in order. The default crowd here is 5 users.

## Limits

- **Claude Code mode runs users one at a time.** Every sub-agent there drives the same browser, so two users at once would click over each other and share a login. The skill runs them in turn, each starting from a closed browser. It takes a few minutes per user and never shows what happens when two people act at the same moment. App mode gives every user its own browser and runs them side by side.
- **Claude Code mode checks address milestones only**, against the pages each user reported. Text milestones are not checked there. If your goal's last milestone is a text one, this mode falls back to each user's own claim for "reached" and the report marks it unverified. For a checked result, make the last milestone an address, or use App mode.
- **Claude Code mode applies the screen size only.** Touch, locale and network speed are App mode features. A user whose sub-agent never records a result counts as `error`.
- Network throttling works in Chromium only.
- Stuck points come with screenshots, not clips.
- A crowd is not part of `tripwire pr`. For a pull request, run it yourself with `--base-url`.

See also: [tester cards](tester-cards.md), [configuration](configuration.md) and the [CLI reference](cli.md).
