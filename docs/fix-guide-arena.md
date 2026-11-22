# Fix Guide arena

Every confirmed bug gets a Fix Guide: where to look, why, what to change and how to retest. For Critical bugs you can ask for more. In the Fix Guide arena, three agents read your code and each propose a fix with a different approach. They attack each other's proposals, a judge scores them on a written rubric, and code picks the winner. It is off by default, because it costs more.

## What it does

For each confirmed Critical bug (duplicates left out, at most 3 bugs per run):

1. **Propose.** Three agents on the cheap model get the same bug and the same evidence, and one approach each:
   - **Smallest change**: find the one wrong line or condition and change only that.
   - **Root cause**: fix the bad value where it is first created, not where it shows.
   - **Guard the edges**: fix this path and name every sibling path that needs the same guard.
2. **Attack.** Each proposal is attacked by one of the other proposers: up to three attacks, labelled FATAL, MAJOR or MINOR.
3. **Judge.** An agent on the `reviewer` model reads the code each proposal names, checks every attack and scores each proposal. It is not told which approach wrote which.
4. **Pick.** Code adds up the scores and picks. The winner becomes the bug's Fix Guide, and the bug file says which approach won, its score and the attacks it survived.

The agents can only read the repo (list files, read a file, search). They cannot run or change anything.

## When it is worth it

- The bug is Critical and a wrong fix would be expensive.
- Tripwire can read the product's source. Without code, there is nothing to argue over.
- You have budget to spare: it is about seven extra agent runs per bug (three proposals, three attacks, one judge).

For most runs the ordinary Fix Guide is enough.

## Turn it on

For one run:

```bash
pnpm tripwire run --fix-arena
```

For every run, in `tripwire.config.ts`:

```ts
fixArena: true,
repo: "../my-shop",   // the product's git repo, read-only
```

`repo` is a path from the project root to a folder with a `.git` in it. The arena reads the code at `HEAD`. On a pull request run it reads the PR's own repo at the head commit, so `repo` is not needed there.

No repo? Tripwire prints a warning, keeps the ordinary Fix Guides and carries on. The arena runs after the report is written, and not at all on a run you stopped. The terminal shows an estimate first, then one line per bug with the winning approach.

There is no dashboard switch for it, and Claude Code mode does not run it.

## The rubric

Each proposal gets 0 to 10 on four lines:

| Criterion | Weight | The question |
|---|---|---|
| `correctness` | 35 | Would this change actually stop the bug, going by the evidence and the code shown? |
| `safety` | 25 | Does it avoid breaking nearby behaviour? |
| `specificity` | 25 | Does it name the file, the place and the change, with no guessing left? |
| `retest` | 15 | Does it say exactly how to check the fix worked? |

The judge can also mark a proposal **fatal**: a flaw it verified in the code that makes the fix wrong or harmful. Then code applies three rules:

- A fatal proposal never beats one that is not.
- Otherwise the higher total wins.
- A tie goes to the earlier proposal.

There is no pass mark. The arena picks the best of three, it does not grade them.

## What "no winner" means

Sometimes nobody wins, and that is fine. It happens when:

- no agent produced a proposal;
- the judge did not score them;
- every proposal had a verified flaw.

In each case the bug keeps its ordinary Fix Guide, and the terminal says "no winner" with the reason. Everything the arena did, proposals, attacks, totals and the reason, is saved to `fix-arena.json` in the run folder, so you can still read the three ideas.

## Related

- [Bug challenge round](challenge.md): the same idea, applied to bugs
- [Configuration](configuration.md) for `fixArena` and `repo`
