# Changelog

All notable changes to Tripwire QA are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-22

First public release.

### Added

**Run modes**
- Claude Code mode: the session is the Lead, sub-agents come from `.claude/agents/`, no API keys.
- App mode: the engine in `packages/core` runs the team with your own API keys or local models.

**Agents and playbooks**
- A Lead agent that plans, spawns sub-agents, fills gaps and compiles the result.
- 17 agent playbooks (the Lead and 16 sub-agents) plus shared rules, a tool reference and the bug
  report format. `pnpm check:playbooks` enforces the structure.
- Custom agent types the Lead can define during a run, saved to `playbooks/custom/`.

**Model providers**
- Five providers: Anthropic, Google, xAI, OpenAI and Ollama, with a strong and a cheap tier.
- A fallback model, cached system prompts where supported, and cost tracking per agent and per run.
- A budget cap: spawning stops at 85% of the budget and every agent stops at 100%.

**Tool layer and safety**
- Browser tools on Playwright with video and trace, axe-core scans, Lighthouse audits, HTTP
  requests, a crawler, layout checks and network profiles.
- Safety enforced in code: target allowlist, environment flag with production restrictions,
  test-account vault with redaction, rate limit and kill switch.
- REA for recon through its MCP server, for the Recon agent only.

**Quality controls**
- Findings board with an evidence gate, a Reviewer pass and dedupe by finding hash.

**Dashboard**
- Local dashboard on 127.0.0.1: projects, runs, pull requests, regression library, playbooks and
  settings, with saved secrets encrypted.
- The QA Floor live view of a run, with replay.

**Reports**
- HTML and PDF reports with a verdict: Ready, Ready with risks or Not ready.
- Bug files, bug clips cut from session video, and a developer handoff pack (`tripwire pack`).

**Pull requests**
- `tripwire pr` with a Change Impact agent, a PASS, WARN or FAIL verdict, a PR comment and a check run.
- A GitHub Action (`action.yml`) and an example workflow.

**Tickets**
- Jira push with one issue per confirmed bug, evidence attached, and no duplicates on a second push.
- The same push to any tracker through MCP, and run summaries to chat through MCP.

**CLI**
- `tripwire` with `init`, `doctor`, `run`, `pr`, `runs`, `report`, `pack`, `jira`, `tickets`, `mcp`,
  `notify`, `providers`, `browsers` and the standalone tools. See `docs/cli.md`.

[0.1.0]: https://github.com/OWNER/tripwire-qa/releases/tag/v0.1.0
