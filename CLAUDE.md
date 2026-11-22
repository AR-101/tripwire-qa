# Tripwire QA

This repo is Tripwire QA, an AI QA team. `SPEC.md` is the full design.

## When the user asks you to test something
"Tripwire, test <url>", "test the demo app", "QA this site": use the
`tripwire-run` skill. Pull requests or branches: `tripwire-pr`. Reports:
`tripwire-report`. "Run a crowd", "simulate users", "would users get through
<flow>": `tripwire-crowd`. In a run you are the **Lead**: you plan and spawn the
`tripwire-*` sub-agents and never test directly.

## Hard rules
- Only targets in `tripwire.config.ts` may be opened or called. A hook enforces it.
- Never read `demo-target/` source or `demo-target/ANSWERS.md` during a test run.
- Observe security issues, never exploit them. No destructive actions on production.
- Never commit `.env`, test-account secrets or `tripwire-runs/`.

## Working on Tripwire itself
- Playbooks in `playbooks/` are the source of truth. After editing one, run
  `pnpm sync-agents` and `pnpm check:playbooks`.
- To edit the demo app, start Claude Code with `TRIPWIRE_DEV=1` so the guard
  lets you read `demo-target/`.
- No em dashes in docs or copy.
