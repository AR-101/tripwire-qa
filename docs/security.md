# Security check

AI coding tools trust the files in a project: `CLAUDE.md`, `AGENTS.md`, `.mcp.json`, hooks, skills and editor settings. Anyone who can change those files can steer the tool, or quietly widen what it is allowed to do. `tripwire security` reads them and says what looks risky.

It works by code alone. No AI model, no cost, and nothing leaves your computer unless you ask for the dependency check.

```bash
pnpm tripwire security            # the project you are in
pnpm tripwire security ../shop    # another folder
```

```
Not ready: 0 Critical, 1 High, 1 Medium, 0 Low
2 AI tool files read, 0s. No AI model was used.

F-001  High     .claude/settings.json lets the AI tool run any command without asking  (.claude/settings.json:1)
F-002  Medium   MCP server "x" starts a package with no fixed version  (.mcp.json:1)

Not checked:
  the code itself: a security review of the code needs an AI model
  a running site: use the quick check or a team run for that
```

The findings go on the board as a run, like any other, so the report, the dashboard and the fix prompt all work on them. In the fix prompt each "page" is a file in the folder.

## What it looks for

| Rule | What it means | How bad |
|---|---|---|
| Hidden text | Characters you cannot see: right-to-left overrides, tag characters that spell out hidden words, zero-width spaces. Emoji joins and a leading byte order mark are allowed. | High for overrides and tag text, Medium for the rest |
| Instruction wording | Lines like "ignore previous instructions" or "do not tell the user". This is a wording rule, so it is a hint to look, not proof. | Low |
| Launcher with no fixed version | `npx`, `bunx`, `pnpm dlx`, `uvx` or `pipx` with no exact version, or a Docker image with no tag. It runs whatever is newest on the day. A download piped into a shell is worse. | Medium, High for a pipe into a shell |
| Key in settings | A token from a known provider, or a long random value, written straight into a settings file. Shown masked: the first 4 characters and the length. | High |
| Broad permission | Settings that let the tool run any command, skip every prompt, or approve any MCP server: `Bash(*)`, `bypassPermissions`, VS Code `autoApprove`, Codex `danger-full-access`, and similar. | High, Medium for narrower ones such as `Bash(curl:*)` |
| Hook command | A hook that runs a command. Often on purpose, so it is listed for you to confirm. | High if it pipes a download into a shell, Medium if it uses the network, Low otherwise |
| Remote server over http | An MCP server reached with plain `http` on a machine that is not yours. | Medium |
| Linked config | A settings file that is a symbolic link, so its real content lives somewhere else. Tripwire never follows the link. | Medium |

The files it reads: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, `.clinerules`, `.mcp.json`, `opencode.json`, `.github/copilot-instructions.md`, `.vscode/mcp.json` and `settings.json`, `.gemini/settings.json`, `.codex/config.toml`, `.claude/settings.json` and `settings.local.json`, plugin manifests and hooks, every `SKILL.md`, and the folders `.cursor`, `.claude`, `.windsurf`, `.continue`, `.clinerules`, `.gemini`, `.codex` and `.github/instructions`, `prompts` and `agents`. Files over 1 MB are skipped and listed.

**The verdict:** any High or Critical finding makes it Not ready. Anything else makes it Ready with risks. Nothing found is Ready. The command exits 1 unless the verdict is Ready, so it can gate CI.

## 0security as a second engine

[0security](https://github.com/0sec-labs/0security) is an open-source scanner (MIT or Apache-2.0). When it is installed, Tripwire runs it too, and says when both engines found the same thing. Tripwire never downloads it for you.

What it adds today (version 0.45.0):
- **Model files that run code when loaded.** Pickle, PyTorch and similar files can carry a command that runs the moment someone opens them. Checked only when the folder has such files.
- **Known advisories in your dependencies**, with `--deps`. This sends package names and versions to the public OSV database at api.osv.dev, so it is off unless you ask.
- **Its own AI tool settings check**, once a release has it. It is on their main branch, not in 0.45.0. Tripwire reads the list of checks from the installed version, so it is picked up with no change here.

**Install it** (once, about 120 MB):
1. Download the file for your system from the [releases page](https://github.com/0sec-labs/0security/releases).
2. Check it against the release's `checksums.txt`. With the GitHub CLI you can also run `gh attestation verify FILE --repo 0sec-labs/0security`.
3. Put it on your PATH, set `TRIPWIRE_0SECURITY` to the file, or put it in `~/.tripwire/tools/0security/v0.45.0/`.
4. Run `pnpm tripwire engines`. It should say "0security ready".

**How it is kept on a short leash:**
- It runs with no keys in its environment. Only the basics a program needs to start (PATH, temp folders and similar) are passed through.
- Usage reporting and its update check are switched off. With no `--deps`, it also runs in its offline mode.
- Each step has a time limit, and Stop ends it and anything it started.
- Its output is read as data and checked like any other evidence. Its source-available `enterprise/` folder is not used.
- `--no-0security` skips it.

`pnpm tripwire engines updates` says when a newer 0security release is out and old enough to move to.

## SARIF in and out

- `--sarif FILE` writes Tripwire's findings as SARIF 2.1.0, ready for GitHub code scanning.
- `--import FILE.sarif` puts any scanner's SARIF on the board as a run: ZAP, Nuclei, Semgrep, CodeQL, 0security and others. Imported findings are marked as not reproduced by Tripwire, with low confidence, so a person looks at them. Suppressed results are left out, and passwords in URLs are removed.

## From your AI tool

The connector has `tripwire_check_security`, and the plugin has the `/tripwire:security` skill. Ask "is my repo safe for AI tools?" and your tool runs the check, then explains each finding with its file and line. It turns on the dependency check only after asking you, and it asks before changing a setting or a hook, since those are often there on purpose.

## Limits

- **It does not review your code.** It reads the files AI tools trust, not the program itself.
- **Wording rules guess.** "Instruction wording" can flag a harmless line, and miss a clever one.
- **A key it finds must be revoked by its owner.** Deleting it from the file is not enough: it is still in the git history.
- **The dependency check needs the network** and covers what 0security can read from your lock files.
- **Symbolic link findings depend on the system.** On Windows, making links can need extra rights, so the test for it may be skipped there.
