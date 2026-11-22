# Security policy

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | Yes |

Fixes go into the latest 0.1.x release.

## Reporting a vulnerability

Please report vulnerabilities in Tripwire QA privately, through GitHub:

1. Go to https://github.com/AR-101/tripwire-qa
2. Open the **Security** tab
3. Choose **Report a vulnerability**

Direct link: https://github.com/AR-101/tripwire-qa/security/advisories/new

Do not open a public issue, discussion or pull request for a security problem.

### What to include

- What the problem is and what an attacker could do with it
- Steps to reproduce, or a small proof of concept
- The Tripwire QA version or commit, your OS and Node version
- The run mode: Claude Code mode or App mode
- Any config that matters, with secrets removed

Do not include real API keys, test-account passwords or data from a product you were testing.

## In scope

- **Allowlist bypass.** Any way to make an agent, a tool or the CLI reach a host that is not in the
  project's allowed targets, or to get around the production restrictions.
- **Secret leakage.** API keys, test-account credentials, session cookies or integration tokens
  ending up in logs, reports, bug files, handoff packs, tickets, PR comments or model prompts where
  they should have been redacted.
- **The dashboard's local-only guarantees.** The dashboard listens on 127.0.0.1 and rejects other
  Host headers. Ways for another machine or another website to reach its API, read its data or start
  a run are in scope, as are weaknesses in how it stores saved secrets.
- **The Claude Code guard hook.** Ways to get past `scripts/guard-hook.mjs` and `tripwire guard`:
  off-allowlist navigation or shell HTTP calls that are not blocked, or the hook failing open.
- **The GitHub Action.** Ways a pull request could use the action to read secrets or write outside
  its permissions.

## Out of scope

- Bugs or vulnerabilities that Tripwire QA finds in someone else's app. Report those to the owner of
  that app.
- Vulnerabilities in dependencies with no way to exploit them through Tripwire QA. Report those
  upstream. A dependency update is still welcome as a normal pull request.
- The bundled demo app. Its bugs are planted on purpose.
- Problems that need an attacker who already controls your machine, your `.env` or your
  `tripwire.config.ts`.
- What a model does with page content you chose to send it. Page content the agents read goes to the
  AI provider you picked. Use local models for sensitive targets.

## What to expect

Tripwire QA is maintained by a small team, so this is best effort:

- We aim to acknowledge a report within a week.
- We will tell you whether we can reproduce it and what we plan to do.
- When a fix ships, we credit you in the advisory unless you ask us not to.

Please give us a reasonable chance to fix the problem before you publish details.

## Responsible use

Only test products you own or have written permission to test.
