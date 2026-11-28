# PR testing

A PR run tests what a branch or pull request changed, then hands back a verdict: PASS, WARN, FAIL or INCOMPLETE. Tripwire builds the head and the base side by side, plans from the diff, tests only what the plan says, and counts only bugs the change introduced. It works on two local branches, on a GitHub PR number and as a GitHub Action.

## How a PR run works

1. **Read the change.** Tripwire diffs base against head and sorts every file into code, style, docs or noise (lockfiles, generated files, tests, repo tooling).
2. **Build both sides.** For each side it takes, in order: a URL you gave, a preview deployment, or a local build from a git worktree using `local.install`, `local.start` and `local.seed`. Head and base run on `local.prPorts`. Every URL must already be a target.
3. **Plan.** Simple changes are planned in code with no model call (see "Style-only changes"). Anything with code in it goes to the Change Impact agent, which maps changed files to features and recommends testers. Code then adds Smoke, and Regression when saved cases match a touched feature. When the project has a [CodeGraph map](engines.md#codegraph-a-map-of-your-code), Tripwire also follows the changed code to the pages and endpoints that use it, tells Change Impact, and adds any page the plan left out.
4. **Test the head build.** Only the plan's agent types can start, plus the Reviewer and a narrow Recon. Anything else is refused and listed as not covered.
5. **Review against base.** The Reviewer repeats each bug on the base build and records `onBase`: `reproduces`, `does not reproduce` or `not checked`.
6. **Finish.** The verdict is computed from the board, the report is built, a PR comment is written to `pr-comment.md`, and the builds are stopped and their worktrees removed.

If the Change Impact agent fails, Tripwire does not guess what is safe. It falls back to testing every critical flow, at risk High, plus the pages a CodeGraph map traced the change to.

## Set up your config

For local builds, tell Tripwire how to run your app and allow both ports:

```ts
export default {
  name: "My shop",
  targets: [
    { url: "http://127.0.0.1:3000", env: "staging" },
    { url: "http://127.0.0.1:4110", env: "preview" },
    { url: "http://127.0.0.1:4111", env: "preview" },
  ],
  local: { install: "npm ci", start: "npm run dev -- --port {port}", port: 3000, prPorts: [4110, 4111] },
};
```

For preview deployments, name the provider and allow the preview hosts:

```ts
targets: [{ url: "https://*-myteam.vercel.app", env: "preview" }],
preview: { provider: "vercel" },   // or "github", "netlify", "render"
```

Finding a preview takes `GITHUB_TOKEN`. When the head comes from a preview, Tripwire does not build the base locally. It uses your first `staging` target as the base build instead, so keep staging on the base branch. With no base at all (and no `--base-url`), there is nothing to compare against and every bug counts as new.

## `tripwire pr`

```bash
# Two local branches. Nothing is posted anywhere.
pnpm tripwire pr --base main --head my-feature

# A GitHub PR by number (needs GITHUB_TOKEN). Add --post for the comment and check run.
pnpm tripwire pr 42 --post

# Builds that are already running
pnpm tripwire pr --base main --head my-feature --head-url http://127.0.0.1:4110 --base-url http://127.0.0.1:4111
```

| Option | Meaning |
|---|---|
| `--repo DIR` | The git repository, when it is not the Tripwire project folder. |
| `--repository owner/name` | The GitHub repository, when the `origin` remote does not say. |
| `--title T` | A title for a local branch run. |
| `--head-url U`, `--base-url U` | Use builds that are already up. Both must be targets. |
| `--post` | Post the PR comment and set the check run. |
| `--budget N`, `--concurrency N` | As in `tripwire run`. |
| `--fail-on fail\|warn\|never` | `fail` (default): FAIL and INCOMPLETE exit 1. `warn`: WARN exits 1 too. `never`: always exit 0. |
| `--keep-builds` | Leave the apps running afterwards. Stop them with `pnpm tripwire pr stop`. |
| `--json` | Progress to stderr, one JSON result on stdout. |
| `--ci` | Inside a GitHub Actions `pull_request` workflow. Reads the event and turns on `--post`. |

Exit codes are the same as everywhere: 0 OK, 1 failed or errored, 2 blocked by the allowlist.

### In Claude Code mode

Say "Tripwire, test PR 42" or "Tripwire, test this branch". The `tripwire-pr` skill runs the same flow in three steps, with your session as the Lead:

```bash
pnpm -s tripwire pr prepare --base main --head my-feature   # builds, run folder, change plan
pnpm -s tripwire pr plan --file tripwire-runs/<id>/change-impact.out.json   # or --fallback
pnpm -s tripwire pr finish                                   # verdict, report, comment, stop builds
```

`pr finish` takes `--post`, `--incomplete`, `--verdict V`, `--no-pdf`, `--keep-builds` and `--json`. The Change Impact sub-agent reads code only through `tripwire pr diff`, `pr files`, `pr read` and `pr grep`. Those are read-only, work on the run's two commits and refuse secrets.

### Try it for free

`pnpm demo:pr-lab` builds a throwaway git repository in `.tripwire/pr-lab` with two PR branches of the demo app, and prints the commands to test them. Add `--github` and it also starts a stand-in GitHub API on 127.0.0.1:4790, so `--post` and `pr <number>` work with nothing leaving your computer.

## Verdict rules

The verdict is computed in code from the findings board. The Lead cannot overrule it. If it tries, the run notes say what Tripwire changed and why.

| Verdict | When | Check run |
|---|---|---|
| FAIL | At least one new bug at High or Critical | fails |
| INCOMPLETE | The run did not finish, and no new High or Critical was found | fails |
| WARN | Only new bugs at Medium or Low | passes |
| PASS | No new bugs | passes |

"New" means the Reviewer did not reproduce it on the base build. A High or Critical bug that was never checked on base counts as new, and the notes say so.

PR runs keep this base-branch check as their proof. The [bug challenge round](challenge.md) does not run on a pull request.

## "Already on main"

Your PR should not be blamed for a bug that was there before it. When the Reviewer reproduces a bug on the base build, the PR comment lists it in its own section:

```text
#### Already on `main` (listed, not counted)
The Reviewer reproduced these on the base build, so this change did not cause them.
```

Those bugs never fail the check. They are still in the report and can still be filed as tickets. To file only the new ones:

```bash
pnpm tripwire jira push --only new
```

## Style-only changes

Two kinds of change are planned in code, with no model call:

| The diff holds | Plan | Risk |
|---|---|---|
| Only stylesheets, images or fonts (plus docs or noise) | Cross-Browser, and Usability and Accessibility, on each critical flow at 1440x900, 768x1024 and 375x812 | Low |
| Only docs, tests, lockfiles or tooling, or nothing at all | Smoke | None |

Nothing else may run in those plans. A CSS-only PR gets checked for overlap, cut-off text, unreachable controls, contrast and visible focus, and no one spends money re-testing logic that did not change.

## The GitHub Action

Copy `examples/github/tripwire.yml` to `.github/workflows/tripwire.yml` in your repository:

```yaml
name: Tripwire QA
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write   # the PR comment
  checks: write          # the Tripwire QA check run
jobs:
  qa:
    if: github.event.pull_request.draft == false && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 45
    env:
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
      TRIPWIRE_TEST_ACCOUNTS: ${{ secrets.TRIPWIRE_TEST_ACCOUNTS }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0   # both commits, for the diff and the base build
      - uses: AR-101/tripwire-qa@v0
        with:
          budget: "5"
          fail-on: fail
```

The action sets up Node, installs Tripwire and Chromium, runs `tripwire pr --ci`, and uploads the run folder as an artifact kept for 14 days.

| Input | Default | Meaning |
|---|---|---|
| `budget` | `"5"` | Most one run may spend, in US dollars |
| `github-token` | `${{ github.token }}` | Token for the comment and the check run |
| `fail-on` | `fail` | `fail`, `warn` or `never`. The check run always shows the real verdict. |
| `working-directory` | `.` | Folder that holds `tripwire.config.ts` |
| `artifact-name` | `tripwire-report` | Name of the uploaded report artifact |

Outputs: `verdict` (PASS, WARN, FAIL or INCOMPLETE) and `run-dir`.

### Permissions and secrets

- **Permissions**: `contents: read`, `pull-requests: write`, `checks: write`.
- **Secrets**: one provider key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY` or `XAI_API_KEY`) and `TRIPWIRE_TEST_ACCOUNTS`. Test accounts only, never real users.
- **Your repository** needs `tripwire.config.ts` with the PR build URLs in `targets`.

The workflow runs on `pull_request`, never `pull_request_target`, so code from a fork never sees your secrets. GitHub gives fork PRs a read-only token and no secrets, so Tripwire cannot run there. The `if:` line skips them, along with drafts.

Your app is started without Tripwire's keys: provider keys, GitHub tokens and test accounts are stripped from the environment of the app under test.

The PR comment is updated in place on each push. It carries a hidden marker, so you get one Tripwire comment per PR, not one per run.
