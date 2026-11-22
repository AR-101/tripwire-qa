# App mode

App mode runs the whole team from the command line or the dashboard, on models you pay for or on free local ones. You bring a provider key (or Ollama), set a budget, and Tripwire runs the Lead, the testers, the Reviewer and the Report agent in one process. This page covers providers, model tiers, budgets, limits, `tripwire run` and what the verdicts mean.

## Providers and keys

Tripwire supports five providers. Any one is enough.

| Provider | Key in `.env` | Default strong model | Default cheap model |
|---|---|---|---|
| Anthropic | `ANTHROPIC_API_KEY` | `claude-opus-5-5` | `claude-haiku-5-5` |
| Google | `GOOGLE_API_KEY` (or `GEMINI_API_KEY`) | `gemini-3.1-pro-preview` | `gemini-3.5-flash` |
| OpenAI | `OPENAI_API_KEY` | `gpt-5.5` | `gpt-5-mini` |
| xAI | `XAI_API_KEY` | `grok-4.6` | `grok-4.3` |
| Ollama | none (`OLLAMA_URL`, default `http://127.0.0.1:11434`) | `qwen3:8b` | `qwen3:4b` |

Copy `.env.example` to `.env` and fill in what you use. `.env` is in `.gitignore`. Values are never printed.

```bash
cp .env.example .env
pnpm tripwire providers          # which providers have keys, and their default models
pnpm tripwire providers check    # sends one small prompt to each (this one costs a little)
```

You can also save keys in the dashboard under Settings. Those are encrypted on your computer and win over `.env`.

## Free local models with Ollama

No key, no bill, nothing leaves your machine except traffic to the site under test.

```bash
ollama pull qwen3:8b
ollama pull qwen3:4b
```

With no provider key in `.env` and no `models` in your config, Tripwire uses Ollama for every role. To mix providers, or to pick other local models, pin them:

```ts
models: {
  lead: "ollama:qwen3:8b",
  strong: "ollama:qwen3:8b",
  cheap: "ollama:qwen3:4b",
  reviewer: "ollama:qwen3:8b",
},
```

In the dashboard, flip on Free mode for a run and it does the same thing without touching the config. Local models are slower and miss more. They are a good fit for sensitive targets and for trying things out.

Two things to know about local models:

- **Context window.** Ollama loads a model with a 4,096-token window unless asked, which is smaller than a playbook plus the tool list. Tripwire asks for 16,384. Change it with `OLLAMA_NUM_CTX` in `.env` (a bigger window needs more memory).
- **Speed.** Replies are streamed, so a slow model does not time out, it just takes a while. Small models on a laptop can spend minutes on one step. A machine with a strong GPU, or a larger model, makes a real difference. `pnpm tripwire doctor` tells you if Ollama is up and has the models.

## Model tiers

Each agent type runs on a tier. The tier decides which model it gets.

| Role | Tier | Agents |
|---|---|---|
| `lead` | strong unless you set `models.lead` | The Lead |
| `strong` | strong | recon, exploratory, change-impact |
| `reviewer` | its own slot | reviewer |
| `cheap` | cheap | smoke, functional, regression, end-to-end, usability-accessibility, cross-browser, api, performance, payments, forms, security-hygiene, report |

How the models are picked when you set nothing:

- The primary provider is the first one with a key, in this order: Anthropic, Google, OpenAI, xAI. No key means Ollama.
- `strong` and `cheap` are the primary provider's defaults. `lead` is the strong model.
- If a second provider has a key, the Reviewer uses that provider's strong model, so bugs are checked by a different model than the one that found them. Otherwise it uses the strong model.

## Override with `models`

`models` in `tripwire.config.ts` takes five keys: `lead`, `strong`, `cheap`, `reviewer`, `fallback`. Each value is written `provider:model`. Any key you leave out keeps its default.

```ts
models: {
  lead: "anthropic:claude-opus-5-5",
  cheap: "anthropic:claude-haiku-5-5",
  reviewer: "openai:gpt-5.5",
  fallback: "google:gemini-3.5-flash",
},
```

An unknown key is an error, not a silent skip. `pnpm tripwire doctor` shows which models App mode will use and whether each can answer.

## The fallback model

Every agent talks to its model through a router.

- After two provider errors on the primary model, the agent switches to the fallback for the rest of its work. A non-retryable error (a bad key, an unknown model) switches at once.
- The fallback is `models.fallback`, or the cheap model of a second provider with a key.
- It is only used when it sits on a different provider than the model it replaces.
- With no fallback, a rate limit or dropped connection is retried after 5, 20 and 60 seconds, then the agent fails.

A switch shows in the run output as `switched model A -> B`.

## Budgets and the 85% rule

Every run has a dollar cap: `--budget`, else `budgetUsd` in the config, else 5.

- At 85% of the budget the Lead can start no new agents. It is told to compile with what it has and to list what was not covered.
- At 100% every agent stops with status `budget`.

Tripwire counts tokens from each provider reply and prices them from its own table. Two things to know:

- Ollama always costs 0.
- A model that is not in the price table is tracked in tokens but adds 0 dollars, so the cap cannot stop it. Check your provider's bill when you use one.

## Concurrency and team size

| Limit | Default | Option | Range |
|---|---|---|---|
| Agents running at once | 4 | `--concurrency` | 1 to 16 |
| Agents in the whole run | 25 | `--max-agents` | 1 to 200 |
| Tool calls per agent | set per agent type | chosen by the Lead | up to 150 |
| Requests per second per target | 5 (`rateLimitPerSecond`) | config only | production is capped at 2 |

Each agent gets its own browser. More agents at once means more memory and more load on your target.

## `tripwire run`

```bash
pnpm tripwire run                                   # full run on the first target
pnpm tripwire run --kind smoke --budget 1
pnpm tripwire run --target http://127.0.0.1:4100 --concurrency 2 --max-agents 10
pnpm tripwire run --fail-on risks --json > result.json
```

| Option | Meaning |
|---|---|
| `--kind full\|smoke` | `full` is the default. `smoke` is a small Recon, the main journey, a review of anything serious, then the report. |
| `--budget N` | Stop spending at N US dollars. |
| `--concurrency N` | Agents at once. |
| `--max-agents N` | Most agents in the run. |
| `--target URL` | One of the targets in `tripwire.config.ts`. Default: the first. |
| `--fail-on not-ready\|risks\|never` | When to exit 1. See below. |
| `--json` | Progress goes to stderr. Stdout gets one JSON result: verdict, bugs, cost, report path. |

`tripwire start` is the same command. Ctrl+C stops every agent and browser, then writes what it has. Servers with `notify.onFinish` get the summary after the run (see [Integrations](integrations.md)).

### Exit codes

| Code | Meaning |
|---|---|
| 0 | OK |
| 1 | Not ready, Incomplete, or an error such as a bad option or a missing key |
| 2 | Blocked by the allowlist in `tripwire.config.ts` |

`--fail-on` moves the line: `not-ready` (default) exits 1 on Not ready or Incomplete, `risks` also exits 1 on Ready with risks, `never` exits 0 whatever the verdict. Errors still exit 1.

## Verdicts, and what "Incomplete" means

The Lead proposes a verdict. Code checks it against the board, so a model cannot wave a release through:

- **Ready**: the Lead's call, and only allowed when the board has no confirmed Critical or High bug.
- **Ready with risks**: the Lead's call, or forced when the Lead said Ready and there is a confirmed High bug.
- **Not ready**: the Lead's call, or forced when there is a confirmed Critical bug.
- **Incomplete**: the Lead did not finish. It hit an error, ran out of steps, was stopped or ran out of budget before compiling.

Incomplete is not a release decision. It means Tripwire cannot vouch for the product either way. The report is still compiled from the board, so bugs found before the stop are kept. If a Critical bug was already confirmed, the verdict is Not ready instead.

A run you stop yourself gets its bug files and `report.html` right away. Build the clips and the PDF later with `pnpm tripwire report`.

PR runs use PASS, WARN, FAIL and INCOMPLETE. See [PR testing](pr-testing.md).
