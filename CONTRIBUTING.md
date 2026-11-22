# Contributing to Tripwire QA

Thanks for helping. This page covers setup, the checks to run, and how to add a playbook, an agent
type or a tool.

## Setup

You need Node 22.18 or newer (CI uses Node 24) and pnpm, which Corepack provides.

```sh
npm install -g pnpm@9
pnpm bootstrap
```

`pnpm bootstrap` installs dependencies and downloads the Chromium builds Tripwire drives. On Linux,
`pnpm bootstrap --with-deps` also installs the system libraries Chromium needs (it asks for sudo).

Then check your setup. This costs nothing:

```sh
pnpm tripwire doctor
```

## Checks to run before a pull request

```sh
pnpm test             # unit tests for core, github, jira and cli
pnpm typecheck        # tsc for the workspace and the dashboard
pnpm check:playbooks  # only needed when you touched playbooks/
```

CI runs the same three, plus a secret scan.

**Tests must not need API keys.** They run with `node --test` against mock providers
(`packages/core/test/mock-providers.ts`) and must pass on a machine with an empty `.env`. Do not add
a test that calls a paid model or a real third-party service.

## Layout

| Path | What it is |
|---|---|
| `packages/core` | The engine: agent runner, team, tool layer, safety, reports, tickets |
| `packages/cli` | The `tripwire` command |
| `packages/web` | The dashboard (Next.js), local only |
| `packages/jira`, `packages/github` | API clients |
| `playbooks/` | The testing knowledge both run modes load |
| `.claude/agents/` | Claude Code mode sub-agents, generated from the playbooks |
| `action.yml` | The GitHub Action |

## Playbooks

A playbook is a Markdown file in `playbooks/` that tells one agent how to do its job. Both run modes
load the same files.

`scripts/check-playbooks.mjs` enforces the format. Every agent playbook must have:

- a title on the first line, such as `# Smoke Agent Playbook`
- each of these `##` sections, spelled exactly:
  1. Mission
  2. When the Lead should use this agent
  3. Inputs you will receive
  4. Procedure
  5. Techniques and checklists
  6. How to judge pass or fail
  7. Worked examples
  8. Common false positives to avoid
  9. Output schema
  10. Stop conditions
- at least two worked examples, each under its own `###` heading inside "Worked examples"
- no em dashes

`_shared-rules.md`, `_tools.md` and `bug-report-format.md` are shared material. The check only
requires that they exist.

### Edit a playbook

1. Edit the file in `playbooks/`.
2. Run `pnpm check:playbooks`.
3. Run `pnpm sync-agents`. It regenerates `.claude/agents/tripwire-*.md` from the playbooks so Claude
   Code mode stays in step. Commit the regenerated files with your change.

### Add a playbook

1. Write `playbooks/<name>.md` with the sections above. Copy the structure of an existing one, such
   as `playbooks/smoke.md`.
2. Add `<name>` to `AGENT_PLAYBOOKS` in `scripts/check-playbooks.mjs`, so the check covers it.
3. Add an entry to `AGENTS` in `scripts/sync-agents.mjs` (model tier and, if it needs fewer tools, a
   tool list), then run `pnpm sync-agents`.
4. Add the agent type to the engine (next section).
5. Run `pnpm check:playbooks` and `pnpm test`.

Good playbooks are specific. Say what to look for, how to judge it, and what not to report. The
"Common false positives to avoid" section matters as much as the procedure.

Files in `playbooks/custom/` are written at run time by the Lead when it defines a new agent type.
They pass the same checks. Do not commit ones produced by your own runs unless you mean to propose
them as built-in playbooks.

## Add an agent type

Agent types for App mode live in `AGENT_TYPES` in `packages/core/src/team.ts`. Each entry has:

- `tier`: `"strong"` or `"cheap"`, the model tier it runs on by default
- `tools`: the names of the tools it may call
- `stepBudget`: its default number of steps

The key must match the playbook's file name. Give an agent the fewest tools that let it do its job.
`rea.*` belongs to Recon only. Add or update a test in `packages/core/test/team.test.ts`.

## Add a tool

Tools are defined with `defineTool` from `packages/core/src/tools/registry.ts`:

```ts
defineTool({
  name: "thing.check",
  description: "What the model reads when deciding to call it.",
  schema: z.object({ url: z.string() }),
  async run(input, ctx) {
    // ctx.guard, ctx.vault, ctx.rate, ctx.kill, ctx.browser, ctx.runDir
    return { ok: true };
  },
});
```

Rules for tools:

- Anything that touches the network must go through the allowlist guard on `ctx`. See the existing
  tools in `packages/core/src/tools/` for the pattern.
- Return errors as thrown `Error`s with a clear message. The executor turns them into text the agent
  can act on, redacts vault secrets and logs every call to `steps.jsonl`.
- Keep output small. Agents pay for every character they read.
- Add the tool's name to the agent types that should have it, document it in `playbooks/_tools.md`,
  and add a test.

## Code style

- TypeScript runs directly on Node with type stripping. There is no build step for the engine or the
  CLI. Use only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties.
  `tsconfig.json` sets `erasableSyntaxOnly`, so `pnpm typecheck` catches these.
- Import local files with their `.ts` extension.
- No em dashes in docs, playbooks or UI copy. Use a comma, a colon or a full stop.
- Plain, direct wording in anything a user reads.
- Do not edit generated files by hand: `.claude/agents/tripwire-*.md`, `docs/cli.md`,
  `docs/cost-guide.md` and `THIRD_PARTY_NOTICES.md`. Change the source and rerun the script named at
  the top of each file.

## The demo app is off limits to agents

`demo-target/` is a small app with planted bugs and an answer key. It exists to measure whether
Tripwire finds bugs by testing. So:

- No agent, playbook, prompt or tool may read the demo's source or its answer key. The agents see the
  demo only through the browser and HTTP, like any other target. The Claude Code guard hook blocks
  reads of the answer key.
- Do not put anything from the answer key into a playbook, a test fixture or an example.
- If you use an AI coding assistant on this repository, keep it out of `demo-target/` as well.

## Safety rules are code

The allowlist, the production restrictions, the test-account vault, the rate limit and the kill
switch are enforced in `packages/core/src/safety.ts` and the tool layer, not only in prompts. A change
that weakens one of them needs a clear reason and tests.

## Commits and pull requests

- One topic per pull request. Small ones get reviewed faster.
- Write commit subjects in the imperative, under about 70 characters: "Add offline profile to net
  tool".
- Say what changed and why in the description, and how you tested it.
- Fill in the pull request checklist.
- Never commit `.env`, API keys, test-account credentials, `tripwire-runs/`, `.tripwire/`, evidence
  files or anything from a client's product.
- Open an issue first for large changes, so nobody builds something that will not be merged.

By contributing you agree that your work is released under the MIT licence in `LICENSE`.

## Security issues

Do not open a public issue for a vulnerability in Tripwire QA. Follow [SECURITY.md](SECURITY.md).
