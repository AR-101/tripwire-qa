# Playbooks

A playbook is a Markdown file that tells one kind of agent how to do its job: what it is for, how to work, how to judge pass or fail and when to stop. Playbooks are the source of truth for both modes. App mode loads them as the agent's instructions. Claude Code mode generates its sub-agents from them. Edit a playbook and the next run follows it.

## What is in `playbooks/`

| File | What it is |
|---|---|
| `lead.md` | The Lead: plan, spawn, monitor, review, compile |
| `recon.md`, `change-impact.md` | Mapping the app, and mapping a diff to features |
| `smoke.md`, `functional.md`, `regression.md`, `end-to-end.md`, `exploratory.md` | The core testers |
| `usability-accessibility.md`, `cross-browser.md`, `forms.md`, `payments.md`, `api.md`, `performance.md`, `security-hygiene.md`, `sinhala-tamil.md` | The specialists |
| `reviewer.md`, `report.md` | Confirming bugs, and writing the report |
| `skeptic.md` | The Skeptic, who attacks serious bugs in the [challenge round](challenge.md) |
| `crowd-user.md` | One simulated user in a [user crowd](crowd.md). Not a tester: it files nothing. |
| `_shared-rules.md` | Hard limits, severity and priority guides, the findings board rules. Every agent gets it. |
| `_tools.md` | The tool reference, with the Claude Code equivalent of each tool |
| `bug-report-format.md` | The shape of a bug report |
| `cards.json` | The personas, tours and techniques that [tester cards](tester-cards.md) and crowds are dealt from |
| `custom/` | Custom playbooks, written by you or by the Lead |

Files that start with `_`, plus `bug-report-format.md`, are shared material, not agents. `cards.json` is data, not a playbook.

Tripwire starts the Skeptic and crowd users itself. The Lead cannot spawn either.

### Projects without a `playbooks/` folder

A project made with `tripwire init` has no `playbooks/` folder, and it does not need one. App mode looks in the project's `playbooks/` first and falls back, file by file, to the playbooks that ship with Tripwire. The same goes for `cards.json`. So you can copy just the one playbook you want to change into your project and leave the rest alone.

## The required sections

Every agent playbook starts with a title line (`# <Name> Playbook`) and has these ten `##` sections, spelled exactly like this:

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

Two more rules:

- "Worked examples" holds at least two examples, each under its own `###` heading.
- No em dashes anywhere. Use a colon, a comma or a full stop.

`scripts/check-playbooks.mjs` checks all of it:

```bash
pnpm check:playbooks
```

It prints one line per playbook (status, example count, line count, and what is wrong) and exits 1 if anything fails. It also checks that the three shared files exist.

## Edit a playbook

1. Open the file in `playbooks/` and make your change. Keep the ten sections.
2. Regenerate the Claude Code sub-agents:

```bash
pnpm sync-agents
```

3. Check your work:

```bash
pnpm check:playbooks
```

App mode reads `playbooks/` at the start of each agent, so step 1 alone changes the next App mode run. Claude Code mode reads the generated copies in `.claude/agents/`, so it needs step 2. Never edit `.claude/agents/tripwire-*.md` by hand. `pnpm sync-agents` deletes and rewrites them.

### Or edit in the dashboard

Open Playbooks in the dashboard (see [Dashboard](dashboard.md)). Each playbook shows whether it passes the checks. Saves run the same checks, and a save that fails is refused with the reason, so a playbook cannot lose a section by accident. After a save, the screen offers to sync the Claude Code agents for you.

### Tips for good edits

- Put rules where the agent will act on them. A check belongs in Procedure or Techniques, not in Mission.
- Add a false positive when the team keeps filing something that is not a bug.
- Keep Output schema in step with what the Lead expects. The Lead reads those fields to decide what to do next.
- Safety limits live in `_shared-rules.md` and are also enforced in code. Removing a line from a playbook does not remove the code check.

## Add a custom playbook

Custom playbooks live in `playbooks/custom/<name>.md`, where `<name>` is lower case with dashes. Use them for a gap no built-in agent fits, for example discount codes, a date picker or role permissions.

1. Copy a built-in playbook that is close to what you need.
2. Save it as `playbooks/custom/<name>.md` and rewrite the ten sections for your case.
3. Run `pnpm sync-agents`. Every file in `playbooks/custom/` becomes a Claude Code sub-agent named `tripwire-custom-<name>`.

How each mode picks it up:

- **Claude Code mode**: after the sync, the Lead can start `tripwire-custom-<name>`. The Lead can also hand the playbook text to the closest built-in sub-agent with "Follow this custom playbook instead of your own".
- **App mode**: custom agent types are registered per run by the Lead (next section). A file in `playbooks/custom/` is not offered to the Lead on its own. Tell the Lead about it in the run notes, or let it define what it needs.

One thing to know: in App mode, a file in `playbooks/custom/` wins over a built-in playbook with the same name. `playbooks/custom/smoke.md` would replace the Smoke playbook. Pick names that do not clash unless that is what you want.

`pnpm check:playbooks` covers the built-in playbooks. The dashboard's Playbooks screen checks custom ones too.

## How the Lead defines custom agents at run time

In App mode the Lead has a tool called `agent.define`. When it finds a gap no built-in agent fits, it writes a full playbook and registers a new agent type for that run:

| Input | Meaning |
|---|---|
| `name` | Turned into a slug, for example "Discount Code Agent" becomes `discount-code-agent` |
| `playbook` | The full Markdown playbook |
| `baseToolsFrom` | The built-in type whose tools and step budget it gets. Default `functional`. |
| `tier` | `strong` or `cheap`. Default `cheap`. |

Tripwire refuses the definition unless the playbook has a title, all ten sections and no em dashes. It also refuses a name that matches a built-in type. On success:

- The playbook is saved to `playbooks/custom/<slug>.md`, so you can read and reuse it.
- The new type is called `custom-<slug>`, and the Lead can start it like any other agent.
- A custom agent can never have more tools than the built-in type it borrows from.

The type exists for that run only. The file stays. In a PR run, a custom type can only start if it is in the change plan, which in practice means it cannot.

## Model tiers per agent type

Each built-in type has a default tier and a default step budget (tool calls). The Lead can override both when it starts an agent. Step budgets are capped at 150.

| Agent type | Tier | Default steps |
|---|---|---|
| recon | strong | 40 |
| exploratory | strong | 80 |
| reviewer | strong (its own model slot) | 20 |
| smoke | cheap | 15 |
| functional | cheap | 60 |
| regression | cheap | 40 |
| end-to-end | cheap | 50 |
| usability-accessibility | cheap | 40 |
| cross-browser | cheap | 50 |
| api | cheap | 40 |
| performance | cheap | 20 |
| payments | cheap | 50 |
| forms | cheap | 50 |
| security-hygiene | cheap | 25 |
| sinhala-tamil | cheap (its `lang.check` asks Gemini Pro) | 30 |
| skeptic | cheap | 25 (in a challenge round: 8 plus 6 per finding) |
| crowd-user | cheap | its persona's patience (25 when the persona sets none) |

Outside this table: the Lead runs on the `lead` model with 120 steps, Change Impact runs on the strong tier with 30 steps, and the Report agent runs on the cheap tier.

In App mode a tier maps to a model through `models` in `tripwire.config.ts` (see [App mode](app-mode.md)). In Claude Code mode, strong-tier sub-agents use your session's model and cheap-tier ones use Haiku. Custom sub-agents made by `pnpm sync-agents` use Haiku.

Tools are also set per type, in code. Only Recon gets the REA tools. Only the Lead and the Reviewer can review a finding. Only a Reviewer can judge a challenge, and the Skeptic can attack but never post, defend or judge. The API agent has no browser. A playbook can ask for a tool, but it only gets what its type allows.
