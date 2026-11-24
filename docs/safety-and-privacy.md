# Safety and privacy

Tripwire drives real browsers against real sites, so its limits are enforced in code, not only in prompts. It can only touch the sites you list, it goes easy on production, it never exploits what it finds, and it keeps its files on your computer. This page says what each guard does, where it lives, what is stored and exactly what leaves your machine.

## Responsible use

Only test products you own or have written permission to test. Tripwire is a QA tool for your own apps and your clients' apps. Pointing it at someone else's site without permission may be illegal where you live, and it is not what this project is for. The dashboard asks you to confirm this before it saves a project.

## The allowlist

The allowlist is the `targets` list in `tripwire.config.ts`. A URL is allowed only when its scheme, host and port match a target. Paths do not matter, origins do. Rules for the one permitted wildcard are in [Configuration](configuration.md).

It is enforced in four places, so one gap does not open the door:

| Where | What it stops | Code |
|---|---|---|
| The browser | Navigation and every request a page makes, WebSockets included. Anything off the allowlist is aborted. | `packages/core/src/tools/browser.ts` |
| The API tool | Direct HTTP calls, the crawler and Lighthouse check the URL before sending. | `packages/core/src/tools/net.ts` |
| The egress proxy | Every browser Tripwire starts sends all its traffic through a local proxy that refuses hosts off the allowlist. It catches what page-level routing cannot see, such as a WebSocket opened inside a worker. | `packages/core/src/tools/egress.ts` |
| The Claude Code hook | Before a tool call runs: browser navigation, shell HTTP calls (`curl`, `wget` and friends) and `WebFetch` to hosts off the allowlist are blocked. | `scripts/guard-hook.mjs`, `tripwire guard` |

Check any URL yourself:

```bash
pnpm tripwire guard https://staging.example.com
```

Exit 0 means allowed. Exit 2 means blocked, and the message says why. The hook fails closed: if the guard cannot run, the call is blocked.

Agents and the Lead never edit the allowlist. Only you do.

## Production rules

Mark a target `env: "production"` and Tripwire becomes read-only there:

- **Clicks**: a button whose name looks like a payment, a deletion or an outgoing message (pay, buy, checkout, delete, cancel, refund, send, invite, transfer and similar) is refused.
- **Page requests**: `DELETE` is blocked. Other write requests are blocked when the path looks like a payment, deletion or message.
- **Direct API calls**: only `GET`, `HEAD` and `OPTIONS`.
- **Dialogs**: a confirm or prompt is never accepted.
- **Rate**: capped at 2 requests per second, whatever your config says.

These are word and path matches, so they are a seat belt, not a guarantee. Test on staging or a preview when you can, and use production for careful, read-only checks.

## Test accounts and the vault

Give Tripwire accounts made for testing. Never real users. Keep the passwords in `.env`:

```ts
testAccounts: "env:TRIPWIRE_TEST_ACCOUNTS",
```

In App mode a vault stands between agents and passwords:

- Agents see each account's role and email. In place of the password they see a placeholder like `{{account.Test User A.password}}`.
- The placeholder is filled in at the moment a tool runs. The model never receives the value.
- Every password is scrubbed from tool output and logs before anything reaches a model, a log file or a report. It shows as `[secret]`.
- An agent that asks for an account that does not exist gets an error. No invented credentials.

Two honest limits:

- In Claude Code mode there is no vault. Sub-agents read test accounts from `tripwire.config.ts` and type them in, so the passwords pass through your Claude Code session.
- Session videos and Playwright traces record what was typed on screen, logins included. Traces are left out of ticket pushes unless you add `--traces`, and you can leave them out of a handoff pack with `--no-traces`.

Use throwaway accounts with no real data and no real payment methods.

## Security issues: observed, never exploited

The Security Hygiene agent checks what anyone can see while using the product: security headers, cookie flags, open directory listings and the like. The shared rules every agent gets say: observe and report only, never pursue, chain or exploit an issue. Agents do not brute-force, guess credentials or run load tests.

Tripwire is not a penetration testing tool, and a clean run is not a security audit.

## Rate limit

`rateLimitPerSecond` in the config (default 5) paces requests per target. All agents in a run share the limit, so ten agents do not mean ten times the load. Production is capped at 2 per second.

## The kill switch

Every run has one switch that aborts every agent loop and closes every browser at once.

- CLI: press Ctrl+C. SIGTERM from a cancelled CI job does the same.
- Dashboard: press Stop on the run, then press again to confirm.
- Claude Code mode: tell the Lead to stop.

A stopped run keeps what it found. Bug files and `report.html` are written straight away. Budgets also stop work on their own: no new agents at 85%, everything stops at 100%.

## What is stored, and where

Everything is on your computer, inside the project folder.

| What | Where |
|---|---|
| Run data: the board, plans, reports, bug files | `tripwire-runs/<id>/` |
| Evidence: screenshots, session videos, bug clips, traces | `tripwire-runs/<id>/evidence/` |
| Agent logs: tool calls and model replies | `tripwire-runs/<id>/steps.jsonl`, `events.jsonl`, `agents/` |
| Saved regression cases | `tripwire-runs/cases/` |
| The ticket ledger | `tripwire-runs/tickets.json` |
| Dashboard projects, settings and saved keys (SQLite) | `.tripwire/tripwire.db` |
| The key that encrypts saved secrets | `.tripwire/secret.key` |
| PR build worktrees, lab state | `.tripwire/` |
| Your provider keys and test accounts | `.env` |

Keys and test accounts saved through the dashboard are encrypted with AES-256-GCM. Their values are never sent back to the browser. Delete a folder and the data is gone. There is no cloud copy.

## Exactly what leaves the machine

Two destinations, always: the target and the AI provider you chose.

1. **The site under test.** Browser traffic and API calls, to allowlisted origins only.
2. **The AI provider for the run.** In App mode, each agent sends:
   - its instructions: the playbooks, the allowed target URLs, test-account roles and emails (never passwords), and its assignment from the Lead;
   - the text results of its tool calls: page snapshots, console messages, network requests and replies, API responses, accessibility and layout findings, and the findings board.

   Screenshots, videos and traces are saved to disk. In App mode the model gets their file paths, not the images. "Ask the Reporter" in the dashboard sends a summary of the run (agents, findings, cost) to the run's cheap model.

In Claude Code mode there is no provider key. Everything the session and its sub-agents read, screenshots included, goes to Anthropic through your Claude Code plan.

For a sensitive target, run on Ollama (Free mode in the dashboard). Then the model runs on your machine and only traffic to the target leaves it.

Only when you set them up, and only when you ask:

- **Jira or an MCP tracker**: bug details and attachments, when you push tickets. Run summaries, when you notify.
- **GitHub**: reading a PR, and posting the comment and check run with `--post` or the Action.

Downloads happen at setup: `pnpm bootstrap` fetches packages and browser builds. The second engine (Selenium) downloads the driver for your installed Chrome from Google the first time it starts; run `pnpm tripwire engines` once so that happens at setup. Its usage statistics are turned off. When Java and Maven are installed, the first REST Assured run makes Maven download REST Assured and JUnit from Maven Central; the same command covers that. `pnpm tripwire engines updates` asks npm and Maven Central for version lists and sends only package names. The Java tests get none of your keys or shell variables unless you pass one by name. The dashboard is built on Next.js. To be sure Next.js's own anonymous usage telemetry is off, set `NEXT_TELEMETRY_DISABLED=1` before `pnpm dashboard`.

When Tripwire starts your app for a PR build, it strips provider keys, GitHub tokens, test accounts and anything named like a key, secret, token or password from that app's environment.

## What never to commit

- `.env` and any `.env.*` file (except `.env.example`)
- `tripwire-runs/`: it holds screenshots, videos and traces of your app, including logins
- `.tripwire/`: the dashboard database and the secret key
- Test-account files, such as `test-accounts*.json`

The repo's `.gitignore` covers all four. `tripwire init` adds the lines for the first three to your project. If you put real passwords straight into `tripwire.config.ts`, you will commit them. Use `env:NAME`.

Before sharing a report or a handoff pack outside your team, remember what is in it: pictures and recordings of your product. Leave traces out when the reader should not see test-account logins.
