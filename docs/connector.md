# Tripwire as a connector

You may already pay for an AI coding tool: Claude Code, Cursor or another one. Tripwire can plug into it, so you can say "check my site and fix what you find" in the tool you already use.

There are three pieces, and you can use any of them on their own.

| Piece | What it does | Needs |
|---|---|---|
| Quick check | Finds problems on a site by code alone | Nothing. No AI model, no key, no cost |
| Fix prompt | Turns a run's bugs into one message for your AI coding tool | Any AI coding tool. Copy and paste |
| Connector | Lets your AI tool run the check and read the bugs itself | A tool that supports MCP servers |

Tripwire does not call a model for any of this. Your own tool does the thinking, on the account you already have.

## Install as a plugin (Claude Code)

The shortest way in. Tripwire then sits in Claude Code's plugin list with its own on and off switch.

```
/plugin install tripwire --marketplace AR-101/tripwire-qa
```

Then ask: "Is Tripwire connected?"

What happens:

1. **The first start installs Tripwire.** It downloads this repository, its parts and a test browser into the plugin's own data folder, about 560 MB. That takes a few minutes, once. While it runs, Tripwire answers "still setting up", and its tools appear on their own when it is done. No restart.
2. **Your project gets set up the first time you use it.** If the folder you have open has no `tripwire.config.ts`, Claude asks which address to test and Tripwire writes the file. It only does that for an address on your computer (localhost or 127.0.0.1). An address on the internet is yours to allow: run `tripwire init --target <address>` in the project, or write the file by hand.
3. **Three skills come with it.** `/tripwire:check` checks the site and says what is broken. `/tripwire:fix` fixes what was found and checks again. `/tripwire:security` checks the project folder itself (see [Security check](security.md)).

It needs Node 22.18 or newer and Git. If the first start fails, the status says why, and the full log is `install.log` in the plugin's data folder.

Already have Tripwire on this computer? Set `TRIPWIRE_HOME` to its folder and the plugin uses that copy instead of installing another.

Working on Tripwire itself: add the repository folder as the marketplace (`claude plugin marketplace add /path/to/tripwire-qa`, then `claude plugin install tripwire@tripwire-qa`). The plugin then runs straight from your checkout.

The plugin is for Claude Code. For Cursor and other tools, use the three steps below.

## Connect in three steps

```bash
pnpm tripwire connect --project "the folder with your site's code"
```

That one command does the setup and tells you what is left:

```
Step 1 of 3, done: Connected in 2.9s. Project "My shop", 2 addresses it may test, 10 tools.
Step 2 of 3, done: Created /path/to/my-shop/.mcp.json (Claude Code).
Step 3 of 3, yours: Restart Claude Code in that folder. It asks once whether to allow the "tripwire" server from this project: say yes.

Then ask Claude Code: "Is Tripwire connected?"
It should answer with your project name, "My shop".
```

1. **It tests the connection first.** It starts the connector exactly the way your AI tool will and asks it who it is. If that fails, nothing is added and it tells you why.
2. **It adds Tripwire to your tool's settings.** `.mcp.json` for Claude Code, `.cursor/mcp.json` with `--client cursor`. Other servers in the file are not touched, and a file that is not valid JSON is left alone.
3. **You restart your tool and ask it "Is Tripwire connected?"** It answers with your project name and the addresses it may test. That is your proof it works.

Prefer clicking? The dashboard has the same three steps under **Settings, Connections, Your AI tool**, with a Test connection button and the settings to copy.

Useful extras:

```bash
pnpm tripwire connect --check        # only test, change nothing
pnpm tripwire connect --remove --project "..."   # take Tripwire out again
```

If the test says "Not connected", run `pnpm tripwire doctor`. The usual causes are no `tripwire.config.ts` in the Tripwire folder, or an old Node (22.18 or newer is needed).

## Quick check

```bash
pnpm tripwire check                       # the first target in tripwire.config.ts
pnpm tripwire check http://127.0.0.1:5188 --max-pages 12
```

It opens pages in Tripwire's guarded browser, following links from the start page, and looks for:

- pages that do not load
- links that lead to a page that is not there
- images that do not show
- serious accessibility problems (axe-core)
- controls a person cannot reach on a phone (375x812)

A check of 6 pages and 134 links takes about a minute and a half. The answer is the same every time, because no model is involved.

Each finding goes on the board with evidence, so everything that works on a team run works here too: `tripwire report`, `tripwire pack`, tickets, and the dashboard.

Three things it is careful about:

- **Servers that never say "not found".** Some servers answer every unknown address with the home page and a success code. The check learns what that looks like first, so a dead link is judged by what comes back, not only by the status code.
- **Scroll animations.** It reads through each page before judging the layout, and only reports a layout problem that is there both at the end of the page and back at the top. A block that is still sliding in is not a bug.
- **The allowlist.** It only opens addresses on your project's targets. Links that leave the site are not followed.

What it does not do: it looks, it does not use the product. Forms, sign-in, buying and anything that needs judgement need a team run.

## Fix prompt

```bash
pnpm tripwire fix-prompt --copy           # the latest run, onto the clipboard
pnpm tripwire fix-prompt <runId> --finding F-002 --min-severity Medium
```

In the dashboard, the run's report page has a **Copy fix prompt** button that does the same.

Paste it into any AI coding tool that has your project open. It contains, for each confirmed bug: the steps to reproduce, what was expected, what happened, where to look, how to retest, and where the evidence files are. It also tells the tool how to work:

- find the real cause before changing anything; the tester could not see the code
- make the smallest change that fixes it
- fix the same mistake where it appears elsewhere, and say where
- if a fix needs something only you can supply (a missing image, real copy, a decision), list it and do not invent it
- if a report looks wrong, say why and leave the code alone

Only what Tripwire observed is in the prompt.

## Connector (MCP server)

MCP is the open standard AI tools use to connect to outside tools. Tripwire can run as an MCP server on your computer.

`tripwire connect` above writes these settings for you. To do it by hand, print them:

```bash
pnpm tripwire mcp config
```

```json
{
  "mcpServers": {
    "tripwire": {
      "command": "node",
      "args": ["/path/to/tripwire-qa/packages/cli/src/index.ts", "mcp", "serve"],
      "env": { "CLAUDE_PROJECT_DIR": "/path/to/your/project" }
    }
  }
}
```

- **Claude Code:** put that block in `.mcp.json` at the top of your project, then restart Claude Code.
- **Cursor:** put it in `.cursor/mcp.json` in your project, or in Cursor's MCP settings.
- **Other tools:** any tool that can start an MCP server over stdio takes the same command, arguments and environment. Check that tool's own documentation for where the settings go.

Then ask in plain words, for example: "Use Tripwire to check the site, then fix the bugs it finds."

The tools your AI tool gets:

| Tool | What it does |
|---|---|
| `tripwire_status` | The project and the addresses Tripwire is allowed to test |
| `tripwire_check_site` | Runs the quick check and returns the findings |
| `tripwire_list_runs` | Recent runs with verdict and bug count |
| `tripwire_list_bugs` | A run's confirmed bugs, plus items that need a person |
| `tripwire_get_bug` | One bug in full, with its Fix Guide and evidence files |
| `tripwire_fix_prompt` | The bugs as fixing instructions |
| `tripwire_report` | Builds report.html and report.pdf |
| `tripwire_replay_journeys` | Replays saved journeys to check nothing else broke |
| `tripwire_setup` | First-time setup for a project with no config: allows one address on this computer |
| `tripwire_check_security` | Checks the project folder's AI tool settings, and its dependencies if asked. See [Security check](security.md) |

## Safety

- The connector runs on your computer and talks only to the AI tool that started it. It opens no network port.
- Every address goes through the allowlist in `tripwire.config.ts`. An AI tool cannot point Tripwire at a site you did not list; it is told to ask you to add it.
- The one thing an AI tool can add by itself is the first address of a project that has no config yet, and only if that address is on your computer. It can never change a config that exists, and never add an address on the internet.
- The connector cannot start a paid team run. Its checks use no model.
- Run ids are checked before any file is read, so a tool cannot ask for files outside the runs folder.
- What your AI tool does with the findings (which files it edits) is that tool's business and follows its own permission rules.

## Limits

- **A team run cannot be started through the connector yet.** For the full team, use `pnpm tripwire run`, the dashboard, or Claude Code mode.
- **The quick check opens up to 40 pages per run.** Larger sites are sampled: it says how many pages it found and did not open.
- **Layout is checked at one phone size**, 375x812.
- **The fix prompt names paths on the site, not files in your code,** unless your project has a [CodeGraph map](engines.md#codegraph-a-map-of-your-code). Tripwire tests from the outside, so without the map your AI tool has to find the matching source file. With it, each bug lists the file and line that serve its page.
