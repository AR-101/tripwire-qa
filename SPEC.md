# Tripwire QA

**An open-source, multi-agent QA team that tests your product, tries to break it, and proves every bug it finds.**

Build spec for Claude Code
Owner: AR (Abdurrahman Ihthisham)
Version: 2.0

---

## 0. How to use this file

Put this file in the root of an empty repo as `SPEC.md`, open Claude Code there, and say:

> Read SPEC.md fully. Build Tripwire QA in the phases listed in section 17. After each phase, run that phase's acceptance checks, show me the results, and wait for my go-ahead before starting the next phase. Ask me before adding any dependency not listed in section 5.

Build one phase at a time. Don't let it build everything in one shot.

---

## 1. What Tripwire QA is

Tripwire QA is a team of AI agents that tests a web product the way a senior QA team would. A **Lead agent** studies the product, writes a test plan, creates specialist **sub-agents**, assigns them work, watches what they find, fills gaps by creating new agents, and compiles:

1. An **overall QA report** with a verdict: Ready, Ready with risks, or Not ready
2. **Bug reports** with steps to reproduce, expected vs actual, severity, priority, screenshots, video and a Playwright trace
3. A **pass/fail verdict on a branch or pull request**, posted back to GitHub
4. Optional **tickets** in Jira, or in any other tracker through MCP

### Three principles

1. **Tools test, models think.** The model decides what to test and judges the result. Real tools do the testing: Playwright drives the browser, axe-core checks accessibility, Lighthouse measures performance, HTTP clients hit APIs, and REA maps how the app works. **No agent may report a bug it did not observe through a tool.**
2. **Knowledge is written once, run cheaply.** A strong model writes detailed testing **playbooks** once. They are saved in the repo. Cheaper models (Claude Haiku, Gemini Flash, local models) load the playbooks and follow them.
3. **Safe by default.** Agents only touch targets the user has allowed, never run destructive actions on production, and never exploit security issues. These rules are enforced in code, not only in prompts.

---

## 2. Two ways to run it (one repo)

| | **Mode A: Claude Code mode** | **Mode B: App mode** |
|---|---|---|
| Who it's for | Me, and anyone with a Claude subscription who uses Claude Code | Anyone who downloads the repo |
| How it runs | Open the repo in Claude Code and say "Tripwire, test https://staging.example.com" | Run the web app locally, open the dashboard, press Run |
| Who pays for AI | Runs inside Claude Code on the user's own Claude plan; no API keys | The user's own API keys (Anthropic, Google, xAI, OpenAI) or free local models (Ollama) |
| Agents live in | `.claude/agents/` (sub-agents) and `.claude/skills/` (skills) | `packages/core` (the app's own agent runner) |
| Output | Reports, screenshots and videos written to `tripwire-runs/` | Dashboard, PDF, database, Jira |
| Browser control | Playwright MCP server, plus the `tripwire` CLI tools | Built-in Playwright tool layer |

**Both modes load the same playbooks** from `/playbooks`. The testing knowledge is written once.

### Note on accounts
App mode does **not** offer "Sign in with Claude" or "Sign in with ChatGPT" to use people's chat subscriptions. Third-party apps are expected to use API keys, so App mode uses API keys or local models only. Anyone who wants to use their Claude subscription uses Mode A, inside Claude Code itself. Check each provider's current terms before changing this.

---

## 3. Architecture

```
            GitHub PR / branch            Dashboard (App mode)
            Claude Code chat (Mode A)     CLI (CI)
                         │                    │
                         └─────────┬──────────┘
                                   ▼
                  ┌─────────────────────────────────┐
                  │        Lead QA Agent (CEO)       │
                  │ plan, spawn, monitor, find gaps, │
                  │ dedupe, review, compile, verdict │
                  └───────────────┬─────────────────┘
                                  │
        ┌──────────────┬──────────┼───────────┬──────────────┐
        ▼              ▼          ▼           ▼              ▼
   Recon (REA)   Change Impact  Smoke   Functional   End-to-End ...
   maps the app  reads the diff         (+ Regression, Exploratory,
                                         Usability, Cross-Browser,
                                         + agents spawned on demand)
        │              │          │           │              │
        └──────────────┴────┬─────┴───────────┴──────────────┘
                            ▼
              ┌───────────────────────────┐
              │        Tool Layer         │
              │ Playwright, axe-core,     │
              │ Lighthouse, HTTP, REA MCP,│
              │ Git, GitHub API           │
              └────────────┬──────────────┘
                           ▼
              ┌───────────────────────────┐
              │  Evidence Store + Database│
              └────────────┬──────────────┘
                           ▼
         Report Agent → PDF / PR comment / Jira / MCP
```

### Hierarchy rules
- The Lead agent **never tests directly**. It plans, spawns, assigns, monitors, reviews and compiles.
- Sub-agents **never spawn other agents**. They send requests to the Lead.
- Sub-agents share information through a **findings board** (Mode B: a DB table; Mode A: `tripwire-runs/<run>/board.jsonl`).

---

## 4. Repo structure (monorepo)

```
tripwire-qa/
├── playbooks/                 # Shared testing knowledge (both modes)
│   ├── _shared-rules.md
│   ├── lead.md
│   ├── recon.md
│   ├── change-impact.md
│   ├── smoke.md
│   ├── functional.md
│   ├── regression.md
│   ├── end-to-end.md
│   ├── exploratory.md
│   ├── usability-accessibility.md
│   ├── cross-browser.md
│   ├── api.md
│   ├── performance.md
│   ├── payments.md
│   ├── forms.md
│   ├── security-hygiene.md
│   ├── bug-report-format.md
│   └── report.md
├── .claude/
│   ├── agents/                # Mode A sub-agents, generated from playbooks
│   ├── skills/                # Mode A skills (tripwire-run, tripwire-pr, tripwire-report)
│   └── settings.json          # MCP servers: playwright, rea
├── packages/
│   ├── core/                  # Agent runner, LLM providers, tools, safety
│   ├── cli/                   # `tripwire` command
│   ├── web/                   # Next.js dashboard (App mode)
│   └── github/                # GitHub Action + PR integration
├── demo-target/               # Small booking app with planted bugs
├── docs/
├── .env.example
├── LICENSE                    # MIT
├── THIRD_PARTY_NOTICES.md     # REA and other licenses
├── SECURITY.md
├── CONTRIBUTING.md
└── README.md
```

---

## 5. Tech stack

| Layer | Choice |
|---|---|
| Language | TypeScript everywhere, pnpm workspaces |
| Dashboard | Next.js (App Router), Tailwind, shadcn/ui |
| Live updates | Server-Sent Events |
| Job queue | BullMQ + Redis for parallel agents (optional: in-process queue when Redis is absent) |
| Database | SQLite via Prisma by default; Postgres optional |
| Browser testing | Playwright (Chromium, Firefox, WebKit), video, screenshots and traces on |
| Accessibility | @axe-core/playwright |
| Performance | Lighthouse (programmatic) |
| Recon / reverse engineering | REA (`rea-agents`, MIT) via its MCP server |
| MCP | Official MCP TypeScript SDK (client) |
| LLM providers | Anthropic SDK, Google Gen AI SDK, xAI API (OpenAI-compatible), OpenAI SDK, Ollama (local) |
| GitHub | Octokit, GitHub Actions |
| PDF | HTML report template printed to PDF with Playwright |
| Validation | zod |
| Secrets | `.env` only; keys entered in Settings stored encrypted locally |

---

## 6. Playbooks: write once with a strong model, run with cheap ones

### How playbooks are made
In Phase 1, Claude Code (running on the strongest model available in my Claude plan) writes every file in `/playbooks`. Each playbook must be **specific and procedural** so a small model can follow it without having to reason from scratch.

### Required structure for every playbook

```markdown
# <Agent name> Playbook

## Mission
One paragraph: what this agent is responsible for.

## When the Lead should use this agent
Triggers and inputs.

## Inputs you will receive
Scope, target URL, app map from Recon, changed files (if PR), test accounts.

## Procedure
Numbered steps. Each step names the tool to call and what to look for.

## Techniques and checklists
Concrete lists (boundary values, interruption tests, WCAG checks, etc.).

## How to judge pass or fail
Exact rules. What counts as a bug, what is "needs review".

## Worked examples
2 to 3 short examples: a situation, what you did, what you reported.

## Common false positives to avoid
Things that look like bugs but are not.

## Output schema
The exact JSON shape to return.

## Stop conditions
When you are done or out of budget.
```

### Model tiers (defaults, changeable in Settings)

| Agent | Default tier | Why |
|---|---|---|
| Lead | Strong (e.g. Claude Sonnet/Opus, Gemini Pro, Grok) | Planning, gap finding, judgment |
| Exploratory | Strong | Open-ended, creative breaking |
| Recon | Strong | Building the app map |
| Change Impact | Strong | Reading code diffs |
| Smoke, Functional, Regression, E2E, Cross-Browser, Usability, API, Forms | Cheap (Claude Haiku, Gemini Flash, local) | Follows the playbook |
| Report | Cheap | Formatting from structured data |
| Reviewer (verifies High/Critical bugs) | Strong, different provider from the finder if possible | Second opinion |

### Cost controls
- Playbooks are sent as cached system prompts where the provider supports prompt caching.
- Agents get the **accessibility tree and visible text**, not raw HTML, to keep tokens low. Screenshots go to vision models only when needed.
- A run-level budget cap (tokens or USD). The Lead stops spawning at 85% and compiles.
- A "Free mode" preset: all agents on Ollama or Gemini Flash free tier.

---

## 7. Model provider layer (App mode)

```ts
interface LLMProvider {
  id: "anthropic" | "google" | "xai" | "openai" | "ollama";
  chat(input: {
    system: string;          // shared rules + playbook
    messages: Message[];
    tools?: ToolDefinition[];
    responseSchema?: ZodSchema;
    maxTokens?: number;
    temperature?: number;
    cacheSystem?: boolean;
  }): Promise<LLMResponse>;
}
```

- Normalize tool calling across all providers.
- Structured output validated with zod; one retry with the validation error, then fail the step.
- Per-agent model selection, fallback model after two provider errors.
- Track tokens and estimated cost per agent and per run.

---

## 8. Tool layer

Every tool call is logged with inputs, outputs and timing.

| Tool | Purpose |
|---|---|
| `browser.open(url, browser, viewport)` | Start Playwright context, video + trace on |
| `browser.click / fill / select / hover / press / scroll` | Interact (prefer role and label locators) |
| `browser.snapshot()` | Accessibility tree + visible text |
| `browser.screenshot(label)` | Save evidence |
| `browser.console()` / `browser.network()` | Console errors, failed or slow requests |
| `browser.setNetwork(profile)` | Slow 3G, offline, high latency |
| `a11y.scan()` | axe-core scan |
| `perf.lighthouse(url)` | Lighthouse audit |
| `api.request(...)` | HTTP request, returns status, timing, body |
| `crawl.sitemap(url, depth)` | Discover routes |
| `rea.*` | REA MCP tools for recon (see section 10) |
| `git.diff(base, head)` / `git.files()` / `git.read(path)` | Read the codebase and branch changes |
| `github.comment / status / checkRun` | Post PR results |
| `findings.post(finding)` | Post to the findings board |
| `evidence.attach(findingId, fileId)` | Link evidence |
| `test.saveCase(testCase)` | Save a passing flow as a regression case |

In Mode A, the same capabilities come from the Playwright MCP server, REA's MCP server, Claude Code's own file and shell tools, and the `tripwire` CLI (`tripwire a11y`, `tripwire lighthouse`, `tripwire evidence`).

### Safety rules (enforced in code)
- **Allowlist:** a run only touches domains in the project's allowed targets. Everything else is blocked.
- **Environment flag:** each target is `staging`, `preview` or `production`. On production: no real payments, no data deletion, no emails to real users, no load tests.
- **Test accounts only** from the project's test-account vault. No invented or brute-forced credentials.
- **Rate limit** per target, configurable.
- **Kill switch** to stop every agent and browser in a run immediately.
- **Observe, don't exploit:** security-related findings are reported, never pursued further.
- **Data notice:** page content the agents read is sent to the chosen AI provider. The app shows this notice when a project is created, and recommends local models for sensitive targets.

---

## 9. The agents

Each agent = `_shared-rules.md` + its own playbook + allowed tools + output schema + step budget.

### 9.1 Shared rules (`playbooks/_shared-rules.md`)

```
You are a senior QA engineer on the Tripwire QA team.

1. Only report what you observed through a tool. Every finding needs evidence.
2. Never guess. If unsure, mark the finding "needs human review" and say why.
3. Stay inside the allowed targets and the environment rules.
4. Think like a real user first, then like someone trying to break the product.
5. Every bug needs: steps to reproduce, expected result, actual result,
   environment, severity, priority, evidence.
6. Severity = how badly it breaks things (Critical, High, Medium, Low).
   Priority = how soon it must be fixed (P1 to P4). They are not the same.
7. Reproduce every bug a second time before reporting. If it does not
   reproduce, mark it "intermittent" and record both attempts.
8. Read the findings board and the app map before starting. Don't repeat work.
9. Stop when your scope is covered or your step budget is used, then return
   your structured result.
```

### 9.2 Lead QA Agent (`lead.md`)

```
You are the Lead QA Manager. You never test. You run the QA team.

1. UNDERSTAND. Read the project brief, requirements, Recon's app map and,
   for a PR run, Change Impact's report.
2. PLAN. Write a test plan: features in scope, critical flows, risk areas
   (money, auth, data loss, core journey), browsers/devices, out of scope.
3. RISK-RANK. Payments, login, sign-up, checkout, booking and data come first.
4. GATE. Run Smoke first. If Smoke is BLOCKED, stop and report.
5. SPAWN. For each piece of work create a sub-agent with: type, scope,
   model tier, step budget, success criteria. Run independent agents in
   parallel.
6. MONITOR. Watch the findings board. Send follow-up agents to suspicious areas.
7. FILL GAPS. Compare coverage to the plan. For every uncovered area, spawn a
   new agent. You may define custom agents (e.g. "Discount Code Agent") by
   writing a focused playbook that follows the standard playbook structure.
   Save useful custom playbooks to /playbooks/custom/ for future runs.
8. REVIEW. Deduplicate, challenge findings without evidence, send every High
   and Critical finding to the Reviewer, confirm severity and priority.
9. VERDICT. Decide: Ready / Ready with risks / Not ready.
   PR runs: PASS (no open High or Critical), WARN (Medium issues only),
   FAIL (any confirmed Critical or High).
10. COMPILE. Hand everything to the Report agent.

Output a coverage matrix: every feature x every test type, marked
Passed / Failed / Not run / Blocked.
At 85% of budget, stop spawning and compile.
```

### 9.3 Recon Agent (`recon.md`), powered by REA

```
Before anyone tests, you study the product and build the APP MAP.

Use REA's MCP tools on the allowed target:
- Websites: page structure, scripts, network observations, routes.
- Electron/JavaScript apps: modules, imports, source maps, routes, IPC.
- If the repo is connected: read the code structure, routes, API handlers,
  auth, payment and data layers.

Produce the app map:
- Every page/route and what it does
- Every form and its fields
- Every API endpoint seen (method, path, auth required)
- Auth flow and user roles
- Third-party services (payments, maps, messaging)
- High-risk areas and why (money, auth, personal data, irreversible actions)
- Suggested attack surface for Exploratory: where breaking is most likely

Observe only. Never modify the target, bypass protections or extract secrets.
Record limitations: what you could not see and why.
```

### 9.4 Change Impact Agent (`change-impact.md`), for branch and PR runs

```
You read the code changes on a branch and decide what must be tested.

1. Get the diff between the base branch and the head branch.
2. For each changed file, map it to features using the app map and the code:
   routes, components, API handlers, database models, shared utilities.
3. Follow the blast radius: if a shared utility, model or API changed, list
   every feature that uses it.
4. Classify risk per change: Critical (payments, auth, data), High (core
   flows), Medium (secondary features), Low (copy, styling).
5. Recommend agents and scope, for example:
   - payment logic changed -> End-to-End + Payments + Regression on checkout
   - CSS/layout only -> Cross-Browser + Usability on affected pages
   - API handler changed -> API + Functional on dependent screens
   - new form -> Forms + Functional + Accessibility
6. Always include Smoke and the regression cases for touched features.

Return: changed areas, blast radius, risk level, recommended test plan.
```

### 9.5 Testing agents

**Smoke** (`smoke.md`): Load main pages, log in with the test account, run the single most important user action. Check console errors, failed requests, blank screens. Max 15 steps. Return PASS or BLOCKED.

**Functional** (`functional.md`): Verify each feature in scope. For every input: valid, invalid, empty, boundaries (min, max, min-1, max+1), very long text, special characters, emoji, leading/trailing spaces, pasted text. Check validation messages, success, error and loading states. Use equivalence partitioning and boundary value analysis.

**Regression** (`regression.md`): Re-run saved regression cases. Compare with the last passing run, including screenshots (visual diff) and load time (flag more than 30% slower). Save new passing flows as cases.

**End-to-End** (`end-to-end.md`): Run full journeys as a real user: land, search, select, sign up or log in, book or buy, pay in test mode, get confirmation, view in account. Check data carries across every step (names, prices, dates, quantities, totals). Then interrupt: back button, refresh mid-flow, double-click submit, session timeout, two tabs.

**Exploratory, "the breaker"** (`exploratory.md`): No script. Start from Recon's suggested attack surface. Heuristics:
- Interrupt flows: back, refresh, close tab, lose connection mid-action
- Abuse inputs: huge numbers, negatives, zero, decimals, past and far-future dates, other languages, `<b>test</b>`, `' OR 1=1` (observe only, never exploit)
- Race conditions: rapid double clicks, double submit, two tabs editing one item
- State: log out in one tab and keep using another, expired sessions, stale data
- URLs: change IDs to see if you can view others' items (report as a possible access-control issue; go no further)
- Network: slow 3G, offline, back online
Time-boxed. Post anything suspicious to the board immediately.

**Usability and Accessibility** (`usability-accessibility.md`): Judge as a first-time user: can the main task be done without help, how many steps, dead ends. Clarity of labels, errors, empty states, CTAs; consistency across pages. axe-core scan plus manual WCAG 2.1 AA checks: contrast, keyboard-only navigation, focus states, alt text, form labels, accessible names.

**Cross-Browser and Device** (`cross-browser.md`): Critical flows on Chromium, Firefox, WebKit at 375x812, 768x1024, 1440x900. Screenshot every combination, flag layout breaks, overlaps, cut-off buttons and behavior differences.

### 9.6 Agents the Lead can spawn on demand

| Agent | When |
|---|---|
| API (`api.md`) | The app has an API. Status codes, error responses, schema, auth required, response times. |
| Performance (`performance.md`) | Slow pages or low Lighthouse scores. LCP, CLS, INP, slow requests. |
| Forms (`forms.md`) | Many forms or high-risk forms. |
| Payments (`payments.md`) | Payments exist. Test-mode cards only: declines, 3-D Secure, refunds, rounding, duplicate charges. |
| Security Hygiene (`security-hygiene.md`) | Visible issues only: missing HTTPS, exposed stack traces, sensitive data in URLs, missing security headers. Never exploit. |
| Custom | Any gap. The Lead writes the playbook. |

### 9.7 Reviewer Agent
Re-checks every High and Critical finding: re-runs the reproduction steps, checks the evidence, and confirms or downgrades. Runs on a strong model, ideally from a different provider than the agent that found the bug.

### 9.8 Report Agent (`report.md`)
Produces: executive summary and verdict, top 3 risks, counts by severity, test plan and scope, coverage matrix, bugs sorted by severity then priority, full bug reports, accessibility and performance summary, what to fix first and what to retest. Plain English a developer and a manager can both read.

---

## 10. REA integration (recon and reverse engineering)

REA ("one MCP for reverse engineering across binaries, applications, and runtime behavior") is an open-source MIT project at `github.com/morluto/rea`, published on npm as `rea-agents`.

- **Install:** `npx rea-agents setup` registers REA's MCP server with the user's agent. Requires Node.js 22.x or newer (check REA's README for exact versions).
- **Mode A:** Tripwire's setup script runs REA setup for Claude Code and lists `rea` in `.claude/settings.json`.
- **Mode B:** the core package connects to REA's MCP server as an MCP client and exposes its tools to the Recon agent only.
- **Use in Tripwire:** website recon (page structure, scripts, network observations, screenshots) and Electron/JavaScript app analysis. Binary and APK analysis are out of scope for v1.
- **Do not vendor REA's code.** Depend on the official package. Only install from `morluto/rea`, rea.tools or the `rea-agents` npm package.
- **Licensing:** credit REA in the README and `THIRD_PARTY_NOTICES.md` and keep its license notice.
- **Rule:** Recon only runs on targets in the allowlist. Commercial tools that REA can use (IDA, Hopper, JEB) are never required by Tripwire.

---

## 11. Branch and pull request testing

### Flow
1. A developer opens or updates a pull request.
2. The Tripwire GitHub Action starts (or the user runs `tripwire pr <number>`, or tells Claude Code "Tripwire, test PR 42").
3. **Get a testable build:** use the PR's preview deployment URL (Vercel, Netlify, Render) if one exists. Otherwise build and start the branch locally in CI using the project's `tripwire.config.ts` (start command, port, seed data).
4. **Change Impact** reads the diff and produces the blast radius and recommended plan.
5. **Recon** refreshes the app map for touched areas only.
6. The **Lead** runs Smoke, then the recommended agents, then regression cases for touched features.
7. **Verdict:**
   - **PASS:** no confirmed High or Critical bugs
   - **WARN:** only Medium or Low issues
   - **FAIL:** any confirmed High or Critical bug
8. Tripwire posts a **PR comment** (summary, verdict, bug list with screenshots, link to full report) and a **GitHub check run** (pass/fail), so teams can block merges on FAIL.

### `tripwire.config.ts` (per project)
```ts
export default {
  name: "GearUP",
  targets: [{ url: "https://staging.gearup.lk", env: "staging" }],
  preview: { provider: "vercel" },              // or "netlify", "local"
  local: { install: "pnpm i", start: "pnpm dev", port: 3000, seed: "pnpm db:seed" },
  testAccounts: "env:TRIPWIRE_TEST_ACCOUNTS",
  criticalFlows: ["sign up", "book a court", "pay", "cancel and refund"],
  budgetUsd: 2,
  models: { lead: "anthropic:claude-sonnet", default: "anthropic:claude-haiku" },
};
```

---

## 12. Mode A details: running inside Claude Code

- `.claude/agents/` holds one sub-agent file per agent. Each is generated from its playbook: frontmatter (name, description, allowed tools) plus the playbook body.
- `.claude/skills/` holds:
  - `tripwire-run`: full test run on a URL
  - `tripwire-pr`: branch or PR run
  - `tripwire-report`: compile the HTML/PDF report from a run folder
- The main Claude Code session acts as the **Lead**, following `playbooks/lead.md`, and delegates to sub-agents.
- Output goes to `tripwire-runs/<timestamp>/`: `plan.md`, `app-map.md`, `board.jsonl`, `bugs/BUG-001.md`, `evidence/`, `report.html`, `report.pdf`.
- A script `pnpm sync-agents` regenerates `.claude/agents/` whenever playbooks change, so both modes stay identical.
- Same safety rules: Mode A reads the allowlist from `tripwire.config.ts` and refuses other targets.

---

## 13. Data model (App mode, Prisma)

```
Project      id, name, config (from tripwire.config), allowedTargets[],
             environment, testAccounts (encrypted), repoUrl, createdAt
Run          id, projectId, kind (full | smoke | regression | pr), prNumber,
             baseRef, headRef, status, budget, tokensUsed, costUsd, verdict,
             startedAt, endedAt
AppMap       id, runId, json, limitations
ChangeSet    id, runId, files (JSON), blastRadius (JSON), risk
Agent        id, runId, type, parentId, model, playbook, scope, status,
             stepsUsed, stepBudget, startedAt, endedAt
Step         id, agentId, toolName, input, output, durationMs, createdAt
Finding      id, runId, agentId, title, type (bug | observation | needs_review),
             severity, priority, status, stepsToReproduce, expected, actual,
             environment, reproduced (yes | no | intermittent),
             reviewedBy, duplicateOfId, hash, externalKey (Jira etc.)
Evidence     id, findingId, kind (screenshot | video | trace | console |
             network | http), path, caption
TestCase     id, projectId, name, steps (JSON), lastResult, lastRunAt
Report       id, runId, htmlPath, pdfPath, summary
Integration  id, projectId, kind (jira | github | mcp), config (encrypted)
Feedback     id, findingId, verdict (not_a_bug | confirmed), reason
```

---

## 14. Bug report format (`playbooks/bug-report-format.md`)

```markdown
## [BUG-042] Refund amount shows wrong total after partial cancellation

**Severity:** High   **Priority:** P1   **Status:** New
**Found by:** End-to-End Agent   **Reviewed by:** Reviewer Agent
**Reproduced:** Yes (2/2)
**Environment:** Staging, Chromium 131, 1440x900, PR #42 (feature/refunds)

### Steps to reproduce
1. Log in as test user A
2. Book 2 slots on Court 3 for tomorrow, 6pm and 7pm
3. Pay with test card 4242 4242 4242 4242
4. Cancel the 7pm slot only

### Expected result
Refund of LKR 2,500 (one slot)

### Actual result
Refund of LKR 5,000 (both slots) shown and processed

### Evidence
- screenshot: refund-summary.png
- video: bug-042-repro.webm
- network: POST /api/refunds returned amount 5000

### Likely cause (from Change Impact)
`services/refunds.ts` changed in this PR; partial cancellation uses booking total.
```

---

## 15. Dashboard (App mode)

1. **Projects:** add project (name, targets, environment, test accounts, repo, requirements upload). Shows the data notice.
2. **New Run:** project, run type (full / smoke / regression / branch or PR), browsers, budget, models per agent, Free mode toggle.
3. **Live Run:** agent tree (Lead on top, live status), activity feed with thumbnails, findings board, top bar (progress, tokens, cost, time, Stop).
4. **Run Report:** verdict, severity chart, coverage matrix, bug list, filters, Download PDF, Push to Jira.
5. **Bug Detail:** full report, screenshots, video player, trace link, Mark not a bug, Create ticket.
6. **Pull Requests:** list of PR runs with verdicts and links to GitHub.
7. **Regression Library:** saved cases, last results, re-run.
8. **Playbooks:** view and edit playbooks, see custom playbooks the Lead created.
9. **Settings:** API keys, Ollama URL, default models per agent, budgets, Jira/GitHub/MCP connections, rate limits.

Design: clean, light and dark mode, Poppins for headings, status colors (green pass, red fail, amber needs review or warn, grey not run). Tripwire brand: a thin taut line motif, accent color amber.

---

## 16. Integrations

- **GitHub:** GitHub Action (`uses: <owner>/tripwire-qa@v1`), PR comments, check runs. Token needs only `pull_requests: write`, `checks: write`, `contents: read`.
- **Jira:** site URL, email and API token. Severity mapped to Jira priority. Push creates one issue per bug with attachments and stores the key. No duplicates (match on finding hash).
- **MCP:** connect any MCP server (Jira, Linear, GitHub, Slack). Ticketing and notifications only; testing uses Tripwire's own tools.
- **CLI:** `tripwire run`, `tripwire pr <n>`, `tripwire report <runId>`. Exit code 1 on FAIL.

### Quality controls
- **Evidence gate:** no evidence, no "bug" (it becomes "needs review").
- **Reproduction gate:** automatic second run.
- **Reviewer pass** on all High and Critical.
- **Dedupe** by page + element + error hash.
- **False-positive learning:** "not a bug" feedback and reasons are added as examples to that project's prompts.
- **Temperature:** 0.2 for testing agents, 0.5 for Exploratory.

---

## 17. Build phases

Build and verify each phase before the next.

**Phase 1: Repo + playbooks**
Monorepo, license, `.env.example`. Write every playbook in `/playbooks` using the strongest available model, following the structure in section 6.
✅ Check: all playbooks exist, each has all required sections and at least 2 worked examples.

**Phase 2: Demo target app**
Small booking app in `/demo-target` with 6 planted bugs:
1. Sign-up accepts an empty password
2. Refund total wrong on partial cancellation
3. Double-click on Pay creates two bookings
4. Mobile layout hides the Confirm button at 375px
5. Low color contrast on the error message
6. Changing the booking ID in the URL shows another user's booking
✅ Check: app runs locally and every bug is manually reproducible. Keep the bug list in `demo-target/ANSWERS.md`, which agents must never read.

**Phase 3: Mode A (Claude Code mode)**
Playwright MCP + REA MCP configured, `.claude/agents` generated from playbooks, skills created, run folder output.
✅ Check: "Tripwire, test the demo app" finds at least 5 of 6 bugs with screenshots and repro steps.

**Phase 4: Core engine (App mode)**
LLM provider layer (all five providers), tool layer, safety layer, agent runner, cost tracking.
✅ Check: same prompt works on all providers with structured JSON; non-allowlisted domains are blocked.

**Phase 5: Lead + team in App mode**
Lead planning, spawning, parallel runs, findings board, gap filling, Reviewer, dedupe.
✅ Check: on the demo app with Haiku for testing agents, finds at least 5 of 6 bugs.

**Phase 6: Dashboard**
All screens in section 15, live updates.
✅ Check: start, watch and stop a run from the browser.

**Phase 7: Reports**
HTML + PDF report, video trimming, bug report files.
✅ Check: PDF with screenshots and video links downloads correctly.

**Phase 8: Branch and PR testing**
Change Impact agent, `tripwire.config.ts`, preview URL detection, local branch build, GitHub Action, PR comment, check run.
✅ Check: a PR to the demo app that introduces a new bug gets a FAIL verdict and a comment; a styling-only PR runs only Cross-Browser + Usability and passes.

**Phase 9: Integrations**
Jira, MCP client, CLI.
✅ Check: bugs pushed to a test Jira project with attachments; second push creates no duplicates.

**Phase 10: Open-source release**
README, docs, CONTRIBUTING, SECURITY, THIRD_PARTY_NOTICES, demo GIF, first release tag.
✅ Check: a fresh clone on a clean machine runs both modes by following only the README.

---

## 18. Open-source release

### License and credits
- MIT license for Tripwire QA.
- `THIRD_PARTY_NOTICES.md` lists REA (MIT), Playwright (Apache 2.0), axe-core (MPL 2.0), Lighthouse (Apache 2.0) and other dependencies with their licenses.

### Never commit
`.env`, API keys, test-account credentials, `tripwire-runs/`, evidence files, client data. Add them to `.gitignore` and run a secret scanner (gitleaks) in CI.

### README outline
1. **Tripwire QA** logo + tagline: "An AI QA team that tests your product, tries to break it, and proves every bug it finds."
2. Demo GIF: agents running live, a bug found with screenshot and video
3. What it does (5 bullets)
4. How it works (the architecture diagram)
5. Quick start, Mode A: Claude Code
6. Quick start, Mode B: App with your own API keys or free local models
7. Branch and PR testing with the GitHub Action
8. Playbooks: how to read, edit and add your own
9. Cost guide: approximate cost per run per model tier
10. **Responsible use:** only test products you own or have written permission to test; data sent to AI providers; production safety rules
11. Credits: REA and other projects
12. Contributing, license

### Repo hygiene
- Issue templates (bug, feature, new playbook)
- `CONTRIBUTING.md` explaining how to add a playbook or agent
- `SECURITY.md` with a contact for reporting vulnerabilities in Tripwire itself
- Semantic versioning, changelog

---

## 19. What not to do

- No bug reports without tool evidence.
- No testing outside the allowlist.
- No destructive actions on production.
- No exploiting security issues; observe and report only.
- No "Sign in with Claude/ChatGPT" in App mode; API keys or local models only.
- No vendored REA code; use the official package.
- No hard-coded keys or committed `.env`.
- No building all phases in one go.
- Agents never read `demo-target/ANSWERS.md`.

---

## 20. Definition of done

- I can run Tripwire inside Claude Code on my own plan with one sentence, and get a run folder with a report and evidenced bugs.
- Anyone can clone the repo, add their own API key (or use Ollama), and run the dashboard locally.
- Recon builds an app map with REA before testing.
- On the demo app, Tripwire finds at least 5 of 6 planted bugs with cheap models running the testing agents.
- A pull request gets the right agents for its changes, and a PASS/WARN/FAIL verdict and comment on GitHub.
- Reports export to PDF, bugs push to Jira without duplicates, and every run shows tokens, cost and a verdict.
