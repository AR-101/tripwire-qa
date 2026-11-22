# @tripwire/core

The engine behind App mode. Claude Code mode shares its allowlist (`config.ts`) and findings board (`board.ts`).

| Part | File | What it does |
|---|---|---|
| Providers | `src/llm/` | One `LLMProvider` interface for Anthropic, Google, xAI (Grok), OpenAI and local Ollama. Normalized tool calls, structured JSON checked with zod (one repair retry), usage in one shape. |
| Router | `src/llm/index.ts` | Per-agent model. Switches to a fallback model after two provider errors. |
| Cost | `src/cost.ts`, `src/llm/pricing.ts` | Tokens and USD per agent and per run. The run budget makes the Lead stop spawning at 85%, and every agent stops at 100%. Models with no known price show as "not priced", never a guess. |
| Safety | `src/safety.ts` | Allowlist, production rules (no payments, deletions, outgoing messages or write requests; 2 req/s cap), per-origin rate limit, kill switch, test-account vault. |
| Tools | `src/tools/` | `browser.*` (Playwright, video + trace always on), `a11y.scan`, `perf.lighthouse`, `api.request`, `crawl.sitemap`, `findings.*`, `evidence.attach`, `test.saveCase`. Every call is validated and logged to `steps.jsonl`. |
| Runner | `src/runner.ts` | Runs one agent: system prompt (shared rules + playbook, cached), tools, step budget, output schema via `submit_result`. |

## How the safety rules are enforced

- **Allowlist.** The browser checks every request the page makes, and Chromium also refuses to resolve any host outside the allowlist. Direct HTTP tools check before they send.
- **Passwords.** Agents write `{{account.<role>.password}}` in a tool input. The vault fills in the real value when the tool runs and removes every secret from tool output, logs and reports. Asking for an account that isn't in the vault is refused.
- **Kill switch.** One per run. It aborts every model call and closes every browser at once.

## Check it

```
pnpm test                         # providers (mock servers), safety, runner, team, tools, tickets, reports
pnpm tripwire providers check     # live: the same prompt on every provider that has a key in .env
```

The provider tests use a local mock of each provider's API, so they need no keys. The live check is the real proof that each provider works.
