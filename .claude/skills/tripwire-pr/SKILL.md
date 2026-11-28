---
name: tripwire-pr
description: Test a branch or pull request with Tripwire QA and give a PASS, WARN, FAIL or INCOMPLETE verdict. Use when the user says "Tripwire, test PR 42", "test this branch", "QA my changes", "did my change break anything", or names a pull request number or branch to test.
---

# Tripwire branch or pull request run (you are the Lead)

Read `playbooks/lead.md` (the PR rules section matters most here),
`playbooks/_shared-rules.md` and `playbooks/change-impact.md`. You never test
and you never read the diff yourself: the Change Impact agent does that.

## 1. Prepare (one command does the builds, the run folder and the plan)
- PR number: `pnpm -s tripwire pr prepare <n>` (needs `GITHUB_TOKEN` or `GH_TOKEN`).
- Branch: `pnpm -s tripwire pr prepare --base <base> --head <branch> [--repo <dir>]`.
  Base is the default branch unless the user says otherwise.
- Add `--head-url <url>` (and `--base-url <url>`) when the user gives a build
  that is already running. Both must be in `targets`; prepare refuses otherwise.
  Never edit the allowlist yourself.

It prints JSON: `run` (the run folder), `head` and `base` (each build's URL),
`change` (the change summary), `plan` and `next`. Style-only or docs-only
changes are planned in code, so `plan` is ready; otherwise `plan` and `next`
say the Change Impact agent must write it first. Tell the user in one line: the branches,
files changed, the head URL and whether the plan is ready.

If prepare fails (a build would not start, a port is busy, a URL is not
allowed), stop and show the user the error and its fix. Do not test anything
else instead.

## 2. Change plan (only when prepare says `needs-change-impact`)
Spawn `tripwire-change-impact` with: the run folder, `Base: <base>`,
`Head: <head>`, the changed file list from prepare, and the saved regression
case names. When prepare printed `codeMap`, pass its `reaches` list too: the
pages and endpoints CodeGraph's map of the code traced the change to. They are
a starting point to check, and `tripwire pr plan` adds any the agent leaves out. It reads code only with `pnpm -s tripwire pr diff|files|read|grep`.
It writes `tripwire-runs/<id>/change-impact.out.json`. Then:
`pnpm -s tripwire pr plan --file tripwire-runs/<id>/change-impact.out.json`.
That prints the final plan (Smoke is added, regression cases for touched
features are matched). If the JSON is rejected, send the agent the error once.
If it fails again, `pnpm -s tripwire pr plan --fallback` puts every critical
flow in scope (risk High), and you tell the user why.

## 3. Test only what the plan says
The plan's agent types are the only testers you may spawn, plus
`tripwire-reviewer` and `tripwire-report`. A hook refuses anything else. If you
think something outside the plan needs testing, list it as not covered in the
summary instead.

Every tester prompt contains:
- `Run folder: tripwire-runs/<id>` and `Target: <headUrl> (preview)`
- `Scope:` exactly the plan's scope for that agent
- `Success criteria:` from the plan, as checkable bullets
- `Step budget:` from the Lead playbook
- `Never open <baseUrl>; that build is for the Reviewer.`

Run Smoke first. If Smoke is BLOCKED, skip to step 5 with `--incomplete`.
Then the rest of the plan in parallel. After each agent returns, record it:
`pnpm -s tripwire run agent <id> --type <type> --status PASS|FAIL|BLOCKED|PARTIAL --summary "<one line>"`.

## 4. Review against the base branch
Every confirmed bug, at any severity, goes to `tripwire-reviewer` with the
base URL (one Reviewer can take several), because only new bugs count:
"Reproduce on the head build first. Then run the same steps on
`<baseUrl>` (the base branch). Post your decision with `onBase`:
`reproduces` (the bug was already there), `does not reproduce` (this change
caused it) or `not checked` (say why)."
A bug that reproduces on base is listed as "Already on <base>" and does not
count against the change.

## 5. Finish
1. Spawn `tripwire-report` with the run folder and a five-sentence summary that
   says what changed, what ran and what was not covered.
2. `pnpm -s tripwire pr finish` (add `--incomplete` if Smoke was blocked or a
   planned agent never finished). It computes the verdict from the board,
   writes the report, `pr-comment.md` and `pr-result.json`, then stops both
   builds and removes the worktrees.
3. Show the user the verdict, the new bugs (id, severity, title), the bugs
   already on base, and the comment path. **Ask before posting** to GitHub;
   on a yes: `pnpm -s tripwire pr finish --post` posts the comment (updated in
   place on later runs) and the check run.

## Verdict rules (computed in code, you only explain them)
- **FAIL**: a new confirmed High or Critical bug.
- **WARN**: only new Medium or Low bugs.
- **PASS**: no new bugs. Bugs already on the base branch never count.
- **INCOMPLETE**: the run could not finish. Like FAIL, it fails the check.

## Rules you never break
- Only allowlisted targets. The head build is for testers, the base build only
  for the Reviewer.
- Never post to GitHub without the user's yes in chat.
- `pnpm -s tripwire pr stop` if you abandon the run, so no build is left running.
