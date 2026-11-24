# Configuration

One file configures a Tripwire project: `tripwire.config.ts` at the project root. Both modes read it. It says which sites may be tested, which accounts to use and where bugs go. Secrets stay out of it and live in `.env`. This page lists every field, every environment variable and the rules for wildcard targets.

## Make one

```bash
pnpm tripwire init --name "My shop" --target https://staging.example.com --env staging
```

`init` writes a starter config with one target and adds `tripwire-runs/`, `evidence/`, `.tripwire/` and `.env` to `.gitignore`. It never overwrites a config that is already there. Tripwire finds the project by walking up from the current folder until it sees `tripwire.config.ts`.

A small, complete example:

```ts
export default {
  name: "My shop",
  targets: [{ url: "https://staging.example.com", env: "staging" }],
  testAccounts: "env:TRIPWIRE_TEST_ACCOUNTS",
  criticalFlows: ["sign up", "log in", "check out"],
  budgetUsd: 2,
  rateLimitPerSecond: 5,
};
```

## Fields

| Field | Type | Default | Example |
|---|---|---|---|
| `name` | string | required | `"My shop"` |
| `targets` | list of `{ url, env }` | required, at least one | `[{ url: "http://127.0.0.1:3000", env: "staging" }]` |
| `targets[].env` | `"staging"`, `"preview"` or `"production"` | required | `"production"` turns on the read-only rules |
| `testAccounts` | list of accounts, or an `env:NAME` string | none | `"env:TRIPWIRE_TEST_ACCOUNTS"` |
| `criticalFlows` | list of strings | none; the Lead derives them from Recon | `["log in", "book and pay"]` |
| `budgetUsd` | number | 5 in App mode | `2` |
| `rateLimitPerSecond` | number | 5 (production is capped at 2) | `3` |
| `models` | object of `provider:model` strings | picked from the keys you have | `{ cheap: "openai:gpt-5-mini" }` |
| `local` | object | none | see below |
| `preview` | `{ provider, waitSec? }` | none | `{ provider: "vercel", waitSec: 300 }` |
| `jira` | object | none | `{ project: "QA" }` |
| `mcp` | `{ servers: { NAME: {...} } }` | none | see [Integrations](integrations.md) |
| `rea` | boolean | `true` | `false` turns REA off for App mode Recon |
| `secondEngine` | boolean | `true` | `false` turns off the Selenium re-checks of bugs and passes. See [Testing engines](engines.md) |
| `challenge` | `"serious"`, `"all"` or `"off"` | `"serious"` | `"all"` puts every bug through the [challenge round](challenge.md) |
| `crowd` | `{ users?, goals? }` | none | see below |
| `repo` | string (a path) | none | `"../my-shop"` |
| `fixArena` | boolean | `false` | `true` turns on the [Fix Guide arena](fix-guide-arena.md) |

The allowlist is the `targets` list. A URL is allowed only when its scheme, host and port match a target. Nothing else can be opened or called, in either mode.

### `models`

Keys: `lead`, `strong`, `cheap`, `reviewer`, `fallback`. Any other key is an error. Details in [App mode](app-mode.md).

### `local`

How to run your app from a checkout. PR runs use it to build both branches. Claude Code mode also uses `start` and `seed` when the target is not answering.

| Field | Type | Default | Example |
|---|---|---|---|
| `local.install` | string | none | `"npm ci"` |
| `local.start` | string | none | `"npm run dev -- --port {port}"` |
| `local.port` | number | 3000 | `4100` |
| `local.seed` | string | none | `"npm run db:reset"` |
| `local.prPorts` | two numbers | `[port, port + 1]` | `[4110, 4111]` |
| `local.readyPath` | string | `"/"` | `"/healthz"` |
| `local.startTimeoutSec` | number | 90 | `180` |

`{port}` in a command is replaced with the port, and `PORT` is set in the environment too. Both PR ports must also be in `targets`, for example `{ url: "http://127.0.0.1:4110", env: "preview" }`.

### `preview`

Where PR preview deployments come from. `provider` is `"github"` (the deployments API), `"vercel"`, `"netlify"` or `"render"`. `waitSec` is how long to wait for the deployment to appear, 600 by default. The preview URL must match a target.

### `jira`

| Field | Type | Default | Example |
|---|---|---|---|
| `jira.project` | string | none (or `JIRA_PROJECT`) | `"QA"` |
| `jira.issueType` | string | `"Bug"` | `"Task"` |
| `jira.labels` | list of strings | `["tripwire"]` | `["tripwire", "web"]` |
| `jira.priorities` | severity to priority name | Critical: Highest, High: High, Medium: Medium, Low: Low | `{ Critical: "Blocker" }` |
| `jira.maxAttachmentMb` | number | 10 | `25` |

### `challenge`

Which bugs must survive the [challenge round](challenge.md) before they count as confirmed. `"serious"` is Critical and High. `"all"` is every bug. `"off"` keeps the single Reviewer pass. `tripwire run --challenge` overrides it for one run. Pull request runs and crowd runs never use the round.

### `crowd`

Goals for the [user crowd](crowd.md) (`tripwire crowd`), and the default crowd size.

| Field | Type | Default | Example |
|---|---|---|---|
| `crowd.users` | number, 2 to 50 | 8 (5 in Claude Code mode) | `12` |
| `crowd.goals` | list of goals | none; the first of `criticalFlows` is used | see below |
| `crowd.goals[].name` | string | required | `"check out"` |
| `crowd.goals[].start` | string (a path) | `"/"` | `"/shop"` |
| `crowd.goals[].milestones` | list of `{ name, url?, text? }` | none | see below |

```ts
crowd: {
  users: 12,
  goals: [{
    name: "check out",
    start: "/",
    milestones: [
      { name: "Reached checkout", url: "^/checkout" },
      { name: "Order placed", text: "Order confirmed" },
    ],
  }],
},
```

A milestone needs `url` (a regular expression tested against the path and query) or `text` (text on the page). The last milestone is the one that means the goal was reached.

### `repo` and `fixArena`

`fixArena: true` turns on the [Fix Guide arena](fix-guide-arena.md) for Critical bugs. It needs code to read, so point `repo` at the product's git repo. The path is taken from the project root, and Tripwire only reads it. Pull request runs already know their repo and do not need `repo`.

```ts
fixArena: true,
repo: "../my-shop",
```

### `mcp.servers`

Each server has either `command` (with `args`, `env`, `cwd`) or `url` (with `headers`), plus optional `tickets`, `notify` and `timeoutSec` (default 30). The full shape is in [Integrations](integrations.md).

## Test accounts

Use accounts made for testing. Never real users.

```ts
// Good: the passwords stay in .env
testAccounts: "env:TRIPWIRE_TEST_ACCOUNTS",
```

```bash
# .env
TRIPWIRE_TEST_ACCOUNTS=[{"role":"Test User A","email":"a@example.test","password":"..."}]
```

Each account needs `role` and `email`. You can also write the list straight into the config, as the demo does, but then the passwords sit in a file you commit. Only do that for throwaway demo accounts. If `testAccounts` is missing, Tripwire reads `TRIPWIRE_TEST_ACCOUNTS` on its own.

## `env:NAME` for secrets

Wherever the config wants a secret, write `env:NAME` and put the value in `.env`. It works in:

- `testAccounts` (the whole list as JSON)
- `mcp.servers.NAME.headers`, for example `{ Authorization: "env:LINEAR_TOKEN" }`
- `mcp.servers.NAME.env`, for stdio servers

If the variable is not set, Tripwire stops with a message that names the variable and never prints a value.

## Environment variables

From `.env.example`:

| Variable | What it is for |
|---|---|
| `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `XAI_API_KEY`, `OPENAI_API_KEY` | Provider keys for App mode. One is enough. |
| `OLLAMA_URL` | Where Ollama listens. Default `http://127.0.0.1:11434`. |
| `OLLAMA_NUM_CTX` | The context window Tripwire asks Ollama for, in tokens. Default 16384. A bigger window needs more memory. |
| `TRIPWIRE_DATABASE_URL` | Moves the dashboard's SQLite file. Default `file:./.tripwire/tripwire.db`. |
| `TRIPWIRE_SECRET_KEY` | The key that encrypts secrets saved in Settings. Leave it empty and Tripwire makes a random one in `.tripwire/secret.key`. |
| `TRIPWIRE_TEST_ACCOUNTS` | Test accounts as a JSON list. |
| `GITHUB_TOKEN` | For `tripwire pr <number>` and `--post`. `GH_TOKEN` works too. |
| `JIRA_SITE`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT` | Jira. See [Integrations](integrations.md). |
| `TRIPWIRE_REA` | `0` turns REA off for App mode Recon. |

Others the code reads:

| Variable | What it is for |
|---|---|
| `TRIPWIRE_PORT` | The dashboard's port. Default 4700. |
| `TRIPWIRE_ROOT` | The project folder the dashboard serves, when it is not the current one. |
| `TRIPWIRE_HEADED` | Set it to see the browser windows instead of running headless. |
| `TRIPWIRE_CHROMIUM_PATH` | A Chromium binary for the Claude Code mode browser. |
| `TRIPWIRE_FFMPEG` | An ffmpeg binary for bug clips. Playwright's own is used by default. |
| `TRIPWIRE_DEV` | Lets the Claude Code guard read `demo-target/` while you work on the demo itself. |
| `GITHUB_API_URL` | GitHub Enterprise, or a local stand-in. |

Claude Code mode needs none of the provider keys.

## Wildcard target rules

Preview hosts change with every PR, so a `preview` target may hold one `*`:

```ts
targets: [
  { url: "https://staging.example.com", env: "staging" },
  { url: "https://*-myteam.vercel.app", env: "preview" },
  { url: "https://deploy-preview-*--mysite.netlify.app", env: "preview" },
],
```

The rules, all checked when the config loads:

- Only `preview` targets may use `*`.
- One `*`, and only in the first part of the host name.
- The target is just `scheme://host[:port]`, with no path.
- The star matches letters, digits and dashes inside that one label. It never crosses a dot.
- Scheme and port still match exactly.
- A pattern that would cover other people's sites is refused. `https://*.vercel.app` is too wide. Add your project name: `https://*-myteam.vercel.app` or `https://*.myapp.example.com`.

A config that breaks a rule does not load, and the error says which target and why. `pnpm tripwire guard <url>` tells you whether one URL is allowed.
