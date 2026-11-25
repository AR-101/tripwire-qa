# CLI reference

Generated from `packages/cli/src/help.ts` by `node scripts/gen-cli-docs.mjs`. Do not edit by hand.

From the repository, run commands as `pnpm tripwire <command>`. The same text is printed by
`tripwire help <command>` and `tripwire <command> --help`.

## Overview

```text
tripwire <command> [options]
Run `tripwire help <command>` or `tripwire <command> --help` for a command's options.

Get going
  init                     a starter tripwire.config.ts and .gitignore lines (never overwrites)
  doctor                   checks Node, the browser, your config, targets and models, with a fix for each
  providers [check]        which AI providers have keys, and a quick check of each
  browsers [install]       which browser engines are installed
  engines [test|updates]   which testing engines are ready; test runs exported API tests; updates lists newer releases

Test (App mode: keys come from .env; Claude Code mode needs none)
  connect                  connect Tripwire to Claude Code or Cursor in three steps, with a connection test
  check [URL]              a quick check by code alone, no AI model: dead links, broken images, accessibility, phone layout
  security [FOLDER]        a security check of the project's AI tool files (and, with 0security, dependencies and model files)
  run                      the whole team: Lead, testers, Reviewer, report. Ctrl+C stops everything
  pr <number>              test a pull request (or --base B --head H, or --ci in a workflow)
  crowd                    simulated users with different personas try one goal; code counts who made it

Results
  runs                     every run with its verdict and bug counts
  report [runId]           bug files, clips, report.html and report.pdf
  journeys [runId]         replay saved journeys by code, with no model: did a flow break, is a bug still there
  fix-prompt [runId]       the bugs as a message to paste into your AI coding tool (--copy for the clipboard)
  pack [runId]             developer handoff zip

Tickets and chat
  jira check               is Jira set up? (writes nothing)
  jira push [runId]        one Jira issue per confirmed bug, screenshots attached, never twice
  tickets push [runId]     the same push to any tracker: --to jira or --to mcp:NAME
  mcp list | mcp tools     the MCP servers in tripwire.config.ts and their tools
  notify [runId]           post the run summary through an MCP server (Slack and friends)

Claude Code mode (run folders)
  run new | current | agent | finish
  board post | list        the findings board (and the challenge round: attack, defend, judge)
  accounts                 the project's test accounts
  cards deal | list        tester cards: one scope, a different persona, tour and technique each
  collect                  move Playwright MCP screenshots and videos into the run
  guard [URL]              the allowlist check the hooks call

Tools (every one checks the allowlist)
  a11y, layout, http, crawl, lighthouse, net

  --version                the tripwire version

Exit codes
  0  OK
  1  FAIL, Not ready, Incomplete, or an error (a bad option, a missing key...)
  2  blocked by the allowlist in tripwire.config.ts
```

## Commands

### `run`, `start`

```text
tripwire run [--kind full|smoke] [--budget 5] [--concurrency 4] [--target URL] [--max-agents 25]
             [--fail-on not-ready|risks|never] [--challenge serious|all|off] [--fix-arena] [--json]
  App mode: the whole team tests the target. Keys come from .env. Ctrl+C stops every agent and browser.
  (tripwire start is the same command.)
  --kind        full (default) or smoke
  --budget      stop spending at this many US dollars (default: budgetUsd in tripwire.config.ts)
  --target      one of the targets in tripwire.config.ts (default: the first)
  --fail-on     not-ready (default): exit 1 on Not ready or Incomplete
                risks: also exit 1 on Ready with risks
                never: exit 0 whatever the verdict (errors still exit 1)
  --challenge   which bugs must survive the challenge round (a Skeptic attacks, a Defender answers,
                a Reviewer judges) before they count: serious (default, Critical and High), all, or off
  --fix-arena   for Critical bugs (at most 3), three fix proposals attack each other and the one left
                standing becomes the Fix Guide. Needs repo in tripwire.config.ts. About 7 model runs a bug.
  --json        progress goes to stderr; stdout gets one JSON result (verdict, bugs, cost, report)
  After the run, MCP servers with notify.onFinish get the summary.

Claude Code mode (the session is the Lead)
  run new [--kind full|smoke|regression|pr] [--target URL]   start a run, prints its folder
  run current                                               print the active run folder
  run agent ID --type T --status PASS|FAIL|BLOCKED|PARTIAL [--summary S]
                                                            record a sub-agent's result
  run finish [--verdict V]                                  mark the active run finished

Exit codes
  0  OK
  1  FAIL, Not ready, Incomplete, or an error (a bad option, a missing key...)
  2  blocked by the allowlist in tripwire.config.ts
```

### `init`

```text
tripwire init [--name NAME] [--target URL] [--env staging|preview|production]
  Writes tripwire.config.ts in this folder with one target, and adds tripwire-runs/, evidence/,
  .tripwire/ and .env to .gitignore. It never overwrites: an existing config is left alone.
  --name     the project's name (default: this folder's name)
  --target   the URL to test (default http://localhost:3000)
  --env      what that URL is (default staging). On production the team never pays, deletes or
             sends messages, and direct API calls are read-only.
```

### `runs`

```text
tripwire runs [--json] [--limit 20]
  Every run in tripwire-runs/, newest first: kind, mode, verdict, bugs by severity, tickets filed.
```

### `report`

```text
tripwire report [runId | runDir] [--no-pdf] [--no-clips] [--force] [--json]
  Brings a run's report up to date: bug clips, bug files, report.html and report.pdf.
  Uses the active run when no run is given.
  --force   cut the clips again even if they are current
  --json    the result as JSON
```

### `pack`

```text
tripwire pack [runId | runDir] [--no-traces] [--no-build] [--out file.zip]
  The developer handoff zip: report, bug files, clips, session videos and traces.
  --no-traces   leave traces out (they record test-account logins)
  --no-build    do not bring the report up to date first
```

### `jira`

```text
tripwire jira check [--json]
  Reads only: whose token it is, the project, its issue types and the priority names Tripwire maps to.

tripwire jira push [runId] [--dry-run] [--only new] [--finding F-001]... [--traces] [--json]
  One Jira issue per confirmed bug, with its screenshots and clip attached, the priority mapped from
  severity, and a tripwire-<hash> label. A second push files nothing new: bugs already filed are
  linked, and a push that stopped halfway only finishes the uploads.
  --dry-run     say what would be filed, file nothing
  --only new    PR runs: leave out bugs that are already on the base branch
  --finding     only this bug (repeat for more)
  --traces      also attach Playwright traces (they record test-account logins)

  Needs JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN in .env, and jira.project in tripwire.config.ts.
```

### `tickets`

```text
tripwire tickets push [runId] --to jira|mcp:NAME [--dry-run] [--only new] [--finding F-001]... [--traces] [--json]
  The same push as `tripwire jira push`, to Jira or to an MCP tracker from tripwire.config.ts
  (mcp.servers.NAME.tickets). MCP trackers get the evidence listed in the ticket, not attached.
```

### `mcp`

```text
tripwire mcp list [--json]
  The MCP servers in tripwire.config.ts: what each runs, and whether it files tickets or posts summaries.

tripwire mcp tools NAME [--json]
  Starts the server, lists its tools, and suggests argument templates for tickets and notify.
  MCP servers here are for tickets and run summaries only. Testing agents never get them.

tripwire mcp serve
  Tripwire as a connector: serves its checks to an AI tool you already use (Claude, Cursor and others
  that speak MCP) over stdio. The tool can run a quick check, list the bugs, read a bug and its Fix
  Guide, get the fix prompt, build the report and replay saved journeys. No model is called by
  Tripwire: the tool that connects does the thinking. Every address still goes through the allowlist.

tripwire mcp config
  Prints the snippet to paste into that tool's MCP settings, with this project's real paths.
```

### `notify`

```text
tripwire notify [runId] --to mcp:NAME [--json]
  Posts a short run summary (verdict, bug counts, the worst bugs, where the report is) with the
  server's notify tool. Uses the active run when no run is given.
```

### `board`

```text
tripwire board post '<json>' | --file f.json    post or update a finding (validated; no evidence → needs_review)
tripwire board list [--type bug|observation|needs_review]   the board's latest state

The challenge round (a serious bug only counts once it survives this)
tripwire board challenge [F-001 ...] [--json]   the claim, the attacks and the answers; with no ids, who still owes what
tripwire board attack --as skeptic-1 '<json>'   {"findingId","attacks":[{"level":"FATAL|MAJOR|MINOR","title","problem"}]}
                                                or {"findingId","none":"what you checked"} when nothing is wrong
tripwire board defend --as <agent id> '<json>'  {"findingId","answers":[{"n":1,"decision":"concede|rebut","answer","evidence":["evidence/x.png"]}]}
                                                a rebuttal needs fresh evidence
tripwire board judge --as reviewer-1 '<json>'   {"findingId","reproduced":true,"freshEvidence":[...],"reason",
                                                 "scores":{"reproduced":0-10,"evidence":0-10,"impact":0-10,"steps":0-10},
                                                 "rulings":[{"n":1,"state":"rebutted|standing"}]}
                                                Tripwire's rules decide the outcome from the scores.
Each takes --file f.json instead of inline JSON.
```

### `collect`

```text
tripwire collect
  Moves the screenshots and videos Playwright MCP saved into the active run's evidence folder.
```

### `guard`

```text
tripwire guard [URL]
  Exit 0 if the URL is allowed, 2 if it is blocked. With no URL it reads a Claude Code hook event
  from stdin and blocks off-allowlist navigation, shell HTTP calls and reads of the demo's answer key.
```

### `a11y`, `layout`, `http`, `crawl`, `lighthouse`, `net`

```text
Tools (all check the allowlist in tripwire.config.ts; output goes to the active run when there is one)
  a11y URL [--viewport 375x812] [--do "fill:Email=x;click:Log in"] [--label name]
  layout URL [--viewport 375x812] [--do "..."] [--label name]
                       controls a person cannot reach (cut off, off-screen, covered)
                       --do steps: fill:Label=value  click:Name  check:Label  uncheck:Label  hover:Name  press:Key  wait:ms  goto:/path
                       a confirm or prompt is dismissed unless "accept" comes right before the click (never on production)
  http METHOD URL [--body JSON] [--header "k: v"]... [--save label] [--session NAME]
                       --session keeps cookies between calls (log in once, then call signed in); values never print
  crawl URL [--depth 2] [--max 60] [--cookie "sid=..."]
  lighthouse URL [--desktop] [--label name]      Lighthouse scores and metrics, report saved to the run
  net URL [--profile slow-3g|fast-3g|high-latency|offline] [--viewport 375x812] [--label name]
                       load a page on a simulated network: screenshot and timings
```

### `doctor`

```text
tripwire doctor [--json]
Checks what a first run trips over and says how to fix each thing: Node version, Chromium,
tripwire.config.ts, whether each target answers, whether App mode's models can answer (keys are
checked for presence only; Ollama is asked which models it has) and the dashboard.
Costs nothing. Exits 1 when something must be fixed first.
```

### `accounts`

```text
tripwire accounts [--json]         the test accounts for this project: roles and emails
tripwire accounts --for-agents     the same with passwords, for sub-agents in Claude Code mode (they cannot
                                   read .env). Test accounts only, never real users.
```

### `cards`

```text
tripwire cards list                                  the personas, tours and techniques in playbooks/cards.json
tripwire cards deal [--type exploratory] [--count 3] [--seed S] [--dry-run]
  Deals tester cards for a crowd: several testers on one scope, each with a different persona,
  tour and technique. Same seed, same deal. In Claude Code mode it records each card under its
  agent id in the current run and prints the notes to paste into each sub-agent's prompt.
  (In App mode the Lead deals with its agent.spawnCrowd tool.)
```

### `crowd`

```text
tripwire crowd [--users 8] [--goal "book a court and pay"] [--seed S] [--target URL] [--base-url URL]
               [--budget 2] [--concurrency 4] [--allow-unpriced] [--dry-run] [--json]
  A crowd of simulated users, each a different persona (a phone in a hurry, a keyboard-only user,
  a first-timer...), tries one goal through the real product. Tripwire counts what happened:
  who reached the goal, who gave up, who got stuck, and where. No Lead and no bug hunt.
  --users          2 to 50 (default: crowd.users in tripwire.config.ts, else 8)
  --goal           a goal named in crowd.goals (with milestones Tripwire checks), or any plain words
  --seed           the same seed deals the same personas in the same order
  --base-url       also run the same crowd on this build first, then compare: who made it before
                   and not now. Both URLs must be targets in tripwire.config.ts.
  --dry-run        print the personas and the cost estimate, spend nothing
  --allow-unpriced run even when the model has no known price (the dollar budget cannot stop it)
  The estimate prints before anything is spent. A place where 3 or more users stopped goes to the
  findings board as needs_review, with their screenshots.
tripwire crowd compare <base run> <head run> [--json]   compare two crowd runs

Claude Code mode (the session runs the users as sub-agents; Tripwire deals and counts)
  crowd new [--users 5] [--goal G] [--seed S] [--target URL]   start a crowd run, prints each user's persona
  crowd record --as user-1 '<json>' | --file f.json            one user's result:
        {"ended":"done|gave_up|out_of_patience","text":"...","urls":["every page it was on"],"steps":12,"evidence":["evidence/user-1-end.png"]}
  crowd finish                                                 counts the crowd, writes crowd.json and the report
```

### `browsers`

```text
tripwire browsers                        which browser engines are installed (chromium, firefox, webkit)
tripwire browsers install NAME... [--dry-run]   download engines with the pinned Playwright (you run this)
```

### `engines`

```text
tripwire engines [--json]
Shows the testing engines and what each does for this project:
  Playwright         drives the browser for every agent
  Selenium WebDriver replays key results in a second, separate driver (starts Chrome once to check it works)
  REST Assured       runs exported API checks as Java tests (runs one sample test to check Java and Maven work)
  Vitest             runs exported API checks as JavaScript tests (runs one sample test)
The choice is made in code from the project's files and what is installed, and each line says why.
Turn the second engine off with secondEngine: false in tripwire.config.ts.

tripwire engines test [runId] [--env NAME]... [--json]
Runs the tests a run exported (exports/vitest and exports/rest-assured) against the first target in the config.
Never on production. Only the variables you name with --env reach the tests. Exits 1 when a test fails
or nothing could run. Java is found from TRIPWIRE_JAVA_HOME, JAVA_HOME, the PATH or the usual install
folders; Maven from TRIPWIRE_MAVEN_HOME, MAVEN_HOME, the PATH or ~/.tripwire/tools.

tripwire engines updates [--min-age DAYS] [--json]
Asks npm and Maven Central for the newest release of each engine Tripwire pins (Playwright, Selenium,
REST Assured, JUnit, Surefire, Vitest) and says what to do: up to date, wait, or update. A release
younger than 14 days (--min-age) is "wait". Only package names are sent. Nothing is installed or changed.
```

### `journeys`

```text
tripwire journeys [runId] [--all] [--repair] [--json]
Replays the journeys a run saved (exports/journeys) in the browser, by code alone: no model, no spend.
A journey is saved when an agent names it and both browser engines agree on it.
  still works           a saved flow passed again
  broke                 a saved flow failed: something it guards changed
  bug still there       a journey that reproduces a bug still passes
  bug no longer shows   that journey fails now: check the fix
--all      every run's journeys, the newest copy of each
--repair   when an element was found another way (recorded when the journey was saved), save that way.
           Only how an element is found can change. What a journey expects is never changed.
Never on production. Exits 1 when a flow broke or a bug is still there.
```

### `check`

```text
tripwire check [URL] [--max-pages 8] [--no-phone] [--json]
  A quick check by code alone: no AI model, no cost, the same answer every time. Opens pages in the
  guarded browser, following links from the start page, and finds:
    pages that do not load              links that lead to a page that is not there
    images that do not show             serious accessibility problems (axe-core)
    controls a person cannot reach on a phone (375x812)
  Each finding goes on the board with evidence, so report, pack and fix-prompt work on it.
  It looks, it does not use the product: forms, sign-in and buying need a team run.
  Exits 1 when it finds problems, 2 when the address is not on the allowlist.
```

### `security`

```text
tripwire security [FOLDER] [--deps] [--no-0security] [--sarif FILE] [--json]
tripwire security --import FILE.sarif
  A security check of a project folder by code alone: no AI model, no cost. It reads the files
  AI coding tools trust and finds what could steer or weaken them:
    hidden characters                    instructions to override rules or hide things
    MCP servers with no fixed version    keys written into MCP settings
    settings that skip permission prompts hooks that run or download commands
    remote MCP servers over plain http   agent files that are symbolic links
  With 0security installed it is also the second engine: its own config check where its version
  has one, and model files that run code when loaded. --deps adds known advisories in your
  dependencies; that sends package names and versions to api.osv.dev, so it is off by default.
  --sarif writes Tripwire's findings as SARIF for GitHub code scanning.
  --import puts any scanner's SARIF (ZAP, Nuclei, Semgrep, CodeQL, 0security...) on the board.
  Exits 1 when it finds problems.
```

### `fix-prompt`

```text
tripwire fix-prompt [runId] [--finding F-001]... [--min-severity High] [--copy] [--json]
  The run's confirmed bugs as one message to paste into any AI coding tool that has your project
  open: each bug with its steps, expected, actual, where to look, how to retest and the evidence
  files. --copy puts it on the clipboard. It asks for small fixes and for anything only you can
  supply (a missing image, real copy) to be listed, not invented.
```

### `connect`

```text
tripwire connect [--client claude|cursor] [--project DIR] [--check] [--remove] [--json]
  Connects Tripwire to the AI tool you already use, in three steps:
    1. tests the connection (starts the connector the way your tool will and asks it who it is)
    2. adds Tripwire to that tool's settings file in your project folder
       Claude Code: .mcp.json     Cursor: .cursor/mcp.json
       Other servers in the file are not touched. A file that is not valid JSON is left alone.
    3. tells you the one thing left for you to do, and what to ask your tool to see it worked
  --project  the folder your AI tool opens (your site's code). This folder when left out.
  --check    only test the connection; change nothing.
  --remove   take Tripwire out of that settings file again.
  Nothing is added if the test fails.
```

### `providers`

```text
tripwire providers                       providers that have credentials, with their default models
tripwire providers check [--provider P] [--model M]
                                         the same small prompt on each: a tool call and structured JSON
```

### `pr`

```text
Branch and pull request runs
  pr <number> [--repo DIR] [--post] [--budget 5] [--fail-on fail|warn|never] [--keep-builds] [--json]
                                      App mode: test a GitHub PR end to end (needs GITHUB_TOKEN)
  pr --base main --head BRANCH [--repo DIR] [--title T]   App mode on two local branches (nothing posted)
  pr --ci                             inside a GitHub Actions pull_request workflow (posts the comment and check)
  pr prepare (<number> | --base B --head H) [--repo DIR] [--head-url U] [--base-url U] [--post]
                                      Claude Code mode, step 1: builds, run folder and change plan
  pr plan --file impact.json | --fallback
                                      Claude Code mode: the Change Impact agent's JSON becomes the plan
                                      (--fallback: it failed, so every critical flow is in scope)
  pr diff [--path P] | files [--under DIR] [--match "*.ts"] [--ref base] | read PATH [--ref base] | grep TEXT [--ref base]
                                      read-only git on the active PR run's two commits (secrets are refused)
  pr finish [--post] [--incomplete] [--verdict V] [--no-pdf] [--keep-builds] [--json]
                                      verdict from the board, report, PR comment (and check run with --post), stop builds
  pr stop                             stop the active PR run's builds and remove its worktrees

Exit codes
  0  OK
  1  FAIL, Not ready, Incomplete, or an error (a bad option, a missing key...)
  2  blocked by the allowlist in tripwire.config.ts
```

## Exit codes

```text
Exit codes
  0  OK
  1  FAIL, Not ready, Incomplete, or an error (a bad option, a missing key...)
  2  blocked by the allowlist in tripwire.config.ts
```
