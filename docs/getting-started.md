# Getting started

Tripwire QA is a QA team that runs on your computer. A Lead agent plans the work and starts testing agents, each one drives a real browser against your web app, a Reviewer confirms the bugs, and a Report agent writes them up. This page takes you from a fresh clone to a finished run on the bundled demo app, in both modes, and lists the errors a first run usually hits.

## What you need

- Node 22.18 or newer. Tripwire runs its TypeScript directly, so older versions will not start.
- pnpm, through Corepack (it ships with Node).
- Git.
- For Claude Code mode: Claude Code. No API key needed.
- For App mode: one AI provider key (Anthropic, Google, OpenAI or xAI), or [Ollama](https://ollama.com) for free local models.

## Set up

```bash
git clone https://github.com/AR-101/tripwire-qa.git
cd tripwire-qa
npm install -g pnpm@9
pnpm bootstrap
```

`pnpm bootstrap` runs `pnpm install`, then downloads the Chromium builds Tripwire drives. On Linux, add the system libraries too (it asks for sudo):

```bash
pnpm bootstrap --with-deps
```

## Start the demo app

The repo ships with a small booking app that has bugs planted on purpose, so the team has something to find. Start it in its own terminal and leave it running:

```bash
pnpm demo
```

It listens on http://127.0.0.1:4100. That address is already on the allowlist in `tripwire.config.ts`.

## Check your setup

```bash
pnpm tripwire doctor
```

`doctor` costs nothing and takes a few seconds. A healthy machine looks like this:

```text
ok    Node        v24.15.0
ok    Config      Courtside (demo): 3 targets on the allowlist
ok    Browser     Chromium is installed
ok    Target      http://127.0.0.1:4100 (staging) answers 200
ok    Target      http://127.0.0.1:4110 (preview) is a PR build port, only up during PR runs
ok    Models      App mode will use anthropic:claude-opus-5-5, anthropic:claude-haiku-5-5
ok    Run folder  runs and evidence go to .../tripwire-qa/tripwire-runs
ok    Dashboard   ready: `pnpm dashboard`, then open http://127.0.0.1:4700

All good. Try `tripwire run --kind smoke`, or say "Tripwire, test <url>" in Claude Code.
```

Each `warn` or `FAIL` line comes with the fix on the line below it. A `warn` on Models only matters for App mode. `doctor` exits 1 when something must be fixed first, and `--json` prints the same checks as JSON.

## Run the demo, way one: Claude Code mode

No key, no `.env`. Your Claude Code session becomes the Lead.

1. Open the `tripwire-qa` folder in Claude Code.
2. Trust the folder if Claude Code asks. The project settings turn on its two MCP servers and its guard hook.
3. Say:

```text
Tripwire, test the demo app
```

The session plans, starts sub-agents, sends serious bugs to a Reviewer and builds the report. More in [Claude Code mode](claude-code-mode.md).

## Run the demo, way two: App mode

App mode uses your own provider key. Copy the example file and fill in one key:

```bash
cp .env.example .env
# then edit .env, for example: ANTHROPIC_API_KEY=...
```

Start with a smoke run. It is the short, cheap one:

```bash
pnpm tripwire run --kind smoke
```

Progress prints one line per event. Ctrl+C stops every agent and browser. When it ends you get the verdict, the confirmed bugs, the cost and the path to the report.

The demo config pins `models` to Anthropic. To use another provider or Ollama, change or remove `models` in `tripwire.config.ts` first. See [App mode](app-mode.md).

Prefer a screen to a terminal? Start the dashboard and use New run:

```bash
pnpm dashboard
```

Then open http://127.0.0.1:4700. See [Dashboard](dashboard.md).

## Where results land

Every run gets its own folder, named by its start time:

```text
tripwire-runs/2026-11-22T10-15-30/
  report.html     the report, open it in a browser
  report.pdf      the same report, ready to send
  report.md       the Report agent's write-up
  bugs/           one Markdown file per confirmed bug, with a fix guide
  evidence/       screenshots, session videos, bug clips, traces
  board.jsonl     the findings board
  run.json        kind, target, verdict, cost
```

Handy follow-ups:

```bash
pnpm tripwire runs              # every run, with verdict and bug counts
pnpm tripwire report            # rebuild the report for the active run
pnpm tripwire pack              # one zip to hand to a developer
```

`tripwire-runs/` is in `.gitignore`. Keep it that way.

## Test your own app

In your project folder:

```bash
pnpm tripwire init --target https://staging.example.com --env staging
```

That writes a starter `tripwire.config.ts` and adds the right lines to `.gitignore`. It never overwrites an existing config. Then read [Configuration](configuration.md) and [Safety and privacy](safety-and-privacy.md). Only test products you own or have written permission to test.

## Troubleshooting

| What you see | Why | Fix |
|---|---|---|
| `tripwire.config.ts not found. Run 'tripwire init' or cd into your project.` | You are outside a Tripwire project. | `cd` into the folder with `tripwire.config.ts`, or run `pnpm tripwire init`. |
| `Tripwire needs Node 22.18 or newer` | Old Node. | Install a newer Node, then run `pnpm bootstrap` again. |
| `Chromium is not installed` | `pnpm install` ran without the browser download. | `pnpm bootstrap` (Linux: `pnpm bootstrap --with-deps`). |
| `http://127.0.0.1:4100 (staging) is not answering` | The demo app is not running. | `pnpm demo` in another terminal. |
| `The run was not started: a model cannot answer.` then `ANTHROPIC_API_KEY is not set` | App mode has no key for the model it picked. | Put the key in `.env`, or point `models` at a provider you have. Claude Code mode needs no key. |
| `Ollama is not answering at http://127.0.0.1:11434` | Ollama is not running. | `ollama serve`, or set `OLLAMA_URL` in `.env`. |
| `Ollama does not have the model qwen3:4b` | The model is not pulled. | `ollama pull qwen3:4b`, or pick a model you have in `models`. |
| The dashboard will not start, port 4700 is taken | Something else uses the port. | Set `TRIPWIRE_PORT=4701` and run `pnpm dashboard` again. |
| `pnpm demo` fails, port 4100 is taken | Usually a demo you started earlier. | Stop the other process, then start it again. |
| `Port 4110 is already in use, so the head build cannot start there.` | A PR run needs its two build ports free. | Stop what runs there, or change `local.prPorts`. |
| `BLOCKED by Tripwire: the allowlist guard could not run` (Claude Code) | Dependencies are missing or the config is broken, so the guard fails closed. | `pnpm install`, then check `tripwire.config.ts`. |
| `BLOCKED: ... is not in the allowlist` (exit code 2) | The URL is not a target. | Add it to `targets` in `tripwire.config.ts` if you may test it. |
| `Unknown option --knd for tripwire run. Did you mean --kind?` | A typo. Tripwire never guesses. | Fix the option, or run `pnpm tripwire run --help`. |

Still stuck? `pnpm tripwire help` lists every command, and `pnpm tripwire <command> --help` shows its options.
