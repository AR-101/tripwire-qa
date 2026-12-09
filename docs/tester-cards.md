# Tester cards

Twenty testers with the same instructions try the same twenty things. Tester cards fix that. Several testers share one scope, word for word, and each is dealt a different card: who they are, where they go and how they push. The persona on a card is not just a costume. It changes the real browser. This page covers the catalogue, how a deal works, what a persona changes, how to deal in both modes and how to add your own entries.

## What a card is

A card has three parts, one from each list in [`playbooks/cards.json`](../playbooks/cards.json):

| Part | What it decides | Example |
|---|---|---|
| Persona | Who the tester is, and how their browser is set up | Phone in a hurry |
| Tour | Where they go | Money tour |
| Technique | How they push | Double submit |

The scope stays the same for everyone in the deal. Only the card differs. Variety finds what repetition misses.

## The catalogue

```bash
pnpm tripwire cards list
```

Tripwire ships 9 personas, 6 tours and 8 techniques, which makes 432 different cards.

**Personas**

| Persona | In short |
|---|---|
| First-timer | Reads before acting, follows the obvious path, gets lost at unclear labels |
| Phone in a hurry | Taps fast on a phone, skips the fine print |
| Power user | Back button, several tabs, deep links, never waits for a spinner |
| Keyboard-only user | Tab, Shift+Tab, Enter, Space and arrow keys. No mouse. |
| Slow connection | Pages load late and in pieces, acts before they finish |
| Careful reader | Reads every label, price and date, and compares pages |
| Tablet visitor | A tablet in portrait, where phone and desktop layouts both fit badly |
| Returning customer | Has an account and a history, comes back to change or repeat something |
| Grandparent | In their seventies and new to apps: reads slowly, unsure of icons, misses small buttons, gives up on unclear errors |

**Tours**: Money tour, Landmark tour, Back-alley tour, Saboteur tour, Interruption tour, Border tour.

**Techniques**: Boundaries, Double submit, State mismatch, Awkward input, Out of order, Stale page, Error recovery, Permission swap.

Each entry has a `how` text the agent reads. Open `cards.json` to see them in full.

## How a deal works

- **Seeded.** The same seed gives the same cards in the same order, on any machine. Give no seed and Tripwire picks one, records it and tells you, so you can repeat the deal later.
- **No repeats.** No two testers in a deal get the same card.
- **Even spread.** Each list is shuffled once with the seed, then walked round and round. A deal of 8 uses every persona once. A deal of 16 uses each one twice.

A deal cannot be larger than the number of different cards.

## What a persona changes in the real browser

Each field of a persona's `profile` maps to a browser setting. App mode applies them before the page opens.

| Field | What it does |
|---|---|
| `viewport` | The screen size, like `390x844`. It wins over any size the agent asks for. |
| `touch` | The browser reports a touch screen. |
| `locale` | The browser's language and region, like `en-GB`. |
| `reducedMotion` | The browser asks pages for reduced motion. |
| `colorScheme` | `light` or `dark`. |
| `network` | `fast-3g`, `slow-3g` or `high-latency`, applied from the first page. Chromium only: other engines stay at full speed. |
| `keyboardOnly` | The tester is told to use the keyboard only, and `browser.click` is refused. If a control cannot be reached with the keyboard, that is the finding. |

A persona may also carry `patience`: the number of actions a simulated user has in a [user crowd](crowd.md). Tester deals ignore it and use the agent type's step budget.

## Dealing in App mode

The Lead has a tool for it: `agent.spawnCrowd`. It gives a tester type, a count from 2 to 12, the one scope they all share and the success criteria. It can pass a `seed` to repeat an earlier deal.

- Cards are for testers that use the product through a browser, usually `exploratory`. Recon, the Reviewer, the API agent, Change Impact and Performance cannot be dealt cards.
- The whole deal must fit the run's agent limit. If it does not, it is refused whole, with the number that would fit.
- The answer holds the agents, the seed and a cost estimate, worked out before anything is spent.

In the terminal you will see a line like `dealt 3 cards (seed 7): 3 agents, about ... model calls, ...`.

## Dealing in Claude Code mode

Here the session is the Lead, so it deals with a command:

```bash
pnpm -s tripwire cards deal --type exploratory --count 3 --seed 7
```

| Option | Meaning |
|---|---|
| `--type` | The agent type. Default `exploratory`. |
| `--count` | 2 to 12. Default 3. |
| `--seed` | Repeat a deal. Default: a fresh seed, printed in the result. |
| `--dry-run` | Print the deal without recording it. Needs no active run. |

A real example, with `--dry-run --count 3 --seed 7`, deals these three:

```text
exploratory-1   Slow connection · Border tour · State mismatch
exploratory-2   Tablet visitor · Saboteur tour · Boundaries
exploratory-3   Phone in a hurry · Money tour · Permission swap
```

For each tester the command prints an `agentId`, the card, the persona's `profile` and the `notes` to paste into that sub-agent's prompt. Without `--dry-run` it also records each card under its agent id in the current run, so the report knows who held what.

The Lead then spawns one sub-agent per entry, with the same scope text for all of them, and tells each its `agentId`.

**Limits in this mode.** The sub-agent sets its persona's screen size itself, with `browser_resize`. Touch, locale and network speed are applied in App mode only. The keyboard-only rule is in the notes the sub-agent reads, but the tool-level refusal of clicks is part of App mode's browser. If a persona depended on one of those, say so when you read the results.

## In the report

A run where any tester held a card gets a **Tester cards** section in `report.html`:

- one row per tester: its card, its confirmed bugs and all its findings;
- three small tables, one each for personas, tours and techniques, with the same counts;
- the deal seed.

A finding counts for the tester that filed it first. Duplicates are left out. Each bug file also names the finder's card next to "found by".

Read it as a hint. A card that found nothing in a deal of three may still be the one that finds the next bug.

## Add your own entries

Copy [`playbooks/cards.json`](../playbooks/cards.json) into your project's `playbooks/` folder and edit it. A project's own `playbooks/cards.json` is used instead of the one Tripwire ships with. It replaces the whole catalogue, so keep the entries you still want.

```json
{
  "id": "night-shift",
  "name": "Night shift",
  "how": "You use the product at 3 am on a dim screen, tired, and you misread small grey text.",
  "profile": { "viewport": "1366x768", "colorScheme": "dark" },
  "patience": 20
}
```

The rules, checked when the file loads:

- `version` is a whole number.
- Each of `personas`, `tours` and `techniques` has at least two entries.
- Every entry has an `id` (lower case letters, digits and dashes, unique in its list), a `name` and a `how` of at least ten characters.
- A persona may add `profile` (the fields in the table above) and `patience` (5 to 80).
- `viewport` looks like `390x844`. `network` is `normal`, `fast-3g`, `slow-3g` or `high-latency`.

A file that breaks a rule does not load, and the error names the field. Check your edit with:

```bash
pnpm tripwire cards list
pnpm tripwire cards deal --dry-run --count 4
```

## Related

- [User crowd](crowd.md): the same personas, used as simulated users chasing one goal
- [Bug challenge round](challenge.md)
- [Playbooks](playbooks.md)
