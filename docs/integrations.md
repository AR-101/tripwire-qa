# Integrations

Tripwire can file its confirmed bugs as tickets and post a run summary to chat. Jira is built in. Anything else (Linear, GitHub Issues, Slack and friends) connects through an MCP server you configure. Both paths share one push engine and one ledger, so a bug is never filed twice. These servers take tickets and run summaries only; testing agents never get them. This page covers setup, the commands, and two local labs that let you try it all for free.

## Jira

### Settings

Put the connection in `.env`:

```bash
JIRA_SITE=https://team.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=...        # from id.atlassian.com, Security, API tokens
```

Put the project in `tripwire.config.ts`:

```ts
jira: { project: "QA" },
```

Optional fields: `issueType`, `labels`, `priorities` and `maxAttachmentMb`. Defaults are in [Configuration](configuration.md).

`JIRA_PROJECT` in `.env` works too when the config has no `jira.project`. You can also fill all of this in on the dashboard, under Settings, Connections. Values saved there win over `.env` and the config, and the token is stored encrypted.

### Check it

```bash
pnpm tripwire jira check
```

This only reads. It shows whose token it is, the project, its issue types and whether each priority name exists, with a `problem` line for anything wrong. It exits 1 until everything lines up.

### Push

```bash
pnpm tripwire jira push --dry-run        # say what would be filed, file nothing
pnpm tripwire jira push                  # the active run
pnpm tripwire jira push 2026-11-22T10-15-30 --finding F-003 --finding F-007
```

| Option | Meaning |
|---|---|
| `--dry-run` | Show what would be filed. |
| `--only new` | PR runs: leave out bugs that are already on the base branch. |
| `--finding F-001` | Only this bug. Repeat for more. |
| `--traces` | Also attach Playwright traces. Opt-in, because traces record test-account logins. |

Only confirmed bugs are pushed. Duplicates and anything you marked "not a bug" stay out.

### What an issue gets

- **One issue per bug**, with the steps, expected and actual results, and the fix guide.
- **Attachments**: the bug's screenshots and its clip, up to `maxAttachmentMb` each. Files that are too big are skipped and named in the output.
- **Priority map**: severity picks the Jira priority through `jira.priorities`. If the project's create screen has no priority field, the issue is still filed and the output says the priority was not set.
- **Labels**: your `jira.labels`, plus `tripwire-<hash>`.

### Dedupe by label

The `tripwire-<hash>` label is how a bug is found again. The hash comes from the bug's page, element and title. Before creating anything, a push:

1. Looks in the ledger. Already there: nothing new is filed, and any uploads a stopped push left behind are finished.
2. Searches Jira for the label. Found: the issue is linked in the ledger, nothing new is filed.
3. Otherwise creates the issue, writes the ledger straight away, then attaches the files.

So a second push files nothing new, a push from another machine does not duplicate, and a crash between creating and attaching never makes a second issue.

## MCP trackers and chat

### Config

Add servers under `mcp.servers` in `tripwire.config.ts`. A server is either a command (stdio) or a URL (HTTP). Never both.

```ts
mcp: {
  servers: {
    tracker: {
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: "env:TRACKER_TOKEN" },
      tickets: {
        create: { tool: "create_issue", args: { title: "{{title}}", description: "{{body}}", teamId: "ABC" } },
        search: { tool: "search_issues", args: { query: "{{marker}}" } },
      },
      notify: { tool: "post_message", args: { channel: "#qa", text: "{{summary}}" }, onFinish: true },
    },
  },
},
```

| Field | Meaning |
|---|---|
| `command`, `args`, `env`, `cwd` | A stdio server. It gets a minimal environment plus the `env` you declare. |
| `url`, `headers` | A Streamable HTTP server. Must be `https`, except on this computer. |
| `tickets.create` | The tool that files a ticket, and its argument template. |
| `tickets.search` | Optional. The tool that finds a ticket again. |
| `notify` | The tool that posts a message. `onFinish: true` posts after every App mode run. |
| `timeoutSec` | Seconds to wait for startup and each call. Default 30. |

Write secrets as `env:NAME` and keep the values in `.env`. You can also add servers on the dashboard under Settings, Connections.

### Templates and fields

Tripwire fills `{{field}}` in every string of `args`. An unknown field is an error, not an empty string.

| For | Fields |
|---|---|
| `tickets` | `{{title}}` `{{body}}` `{{severity}}` `{{priority}}` `{{page}}` `{{marker}}` `{{runId}}` `{{findingId}}` |
| `notify` | `{{summary}}` `{{verdict}}` `{{runId}}` `{{project}}` `{{bugCount}}` `{{reportPath}}` |

`{{marker}}` is the bug's Tripwire ID. Put it in the search template. A search hit only counts when the result really contains that marker. With no search tool, the ledger alone stops duplicates.

### See what a server offers

```bash
pnpm tripwire mcp list           # your servers, and what each is set up to do
pnpm tripwire mcp tools tracker  # start it, list its tools, suggest a mapping
```

`mcp tools` reads each tool's input schema and prints a starting `tickets` and `notify` mapping for your config. Fields it could not guess are listed for you to fill in.

### Push tickets

```bash
pnpm tripwire tickets push --to mcp:tracker --dry-run
pnpm tripwire tickets push --to mcp:tracker
pnpm tripwire tickets push --to jira     # the same as tripwire jira push
```

It takes the same options as `jira push`. MCP has no general way to upload files, so the ticket body lists the screenshots and the clip by path instead of attaching them.

### Notify

```bash
pnpm tripwire notify --to mcp:tracker
```

It posts a short summary of the active run (or a run id you pass): project, run, verdict, bug counts by severity, the worst bugs and where the report is. With only one server that has a `notify` mapping, you can leave `--to` out.

## Try it for free: the local labs

Both labs run on your computer. Nothing leaves it.

### Stand-in Jira

```bash
pnpm demo:jira-lab
```

It starts a stand-in Jira on http://127.0.0.1:4791 with a project `QA` and prints the three lab values to use for `JIRA_SITE`, `JIRA_EMAIL` and `JIRA_API_TOKEN`. Set them in your shell or `.env`, then in another terminal:

```bash
pnpm tripwire jira check
pnpm tripwire jira push
```

Open http://127.0.0.1:4791/__state to see what was filed. `pnpm demo:jira-lab --no-priority` makes its create screen refuse the priority field, so you can see that path too. Requests are logged to `.tripwire/fake-jira.jsonl`.

### Stand-in MCP tracker

`scripts/mcp-lab-tracker.mjs` is a tiny tracker that speaks MCP over stdio, with three tools: `create_issue`, `search_issues` and `post_message`. The demo config already wires it up as the server `lab`, and Tripwire starts it for you:

```bash
pnpm tripwire mcp tools lab
pnpm tripwire tickets push --to mcp:lab
pnpm tripwire notify --to mcp:lab
```

Its state is a JSON file, `.tripwire/mcp-lab-tracker.json`.

## The ledger

`tripwire-runs/tickets.json` records which bug has which ticket, across every run of the project. It sits next to the run folders.

- It is keyed by tracker and finding hash, so a later run that finds the same bug links to the issue filed before.
- Each entry holds the ticket key and URL, its run and finding, the files attached and any still waiting to upload. Nothing secret.
- Lose it and nothing breaks for trackers that can search: the next push finds the tickets again by label or marker.

After a push, the bug files and `report.html` are rebuilt so they show the ticket keys. `pnpm tripwire runs` shows a ticket count per run.
