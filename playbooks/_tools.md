# Tool Reference

Playbooks name tools with the App mode (Mode B) names on the left. In Claude
Code mode (Mode A), use the equivalent on the right.

| Tripwire tool | What it does | Mode A equivalent |
|---|---|---|
| `browser.open(url, browser, viewport)` | Start a browser context, video + trace on | Playwright MCP `browser_navigate` (+ `browser_resize`) |
| `browser.click(target, dialog?)` | Click by role/label/text; `dialog: "accept"` says yes to a confirm it opens | `browser_click`, then `browser_handle_dialog` |
| `browser.fill(target, text)` | Type into a field (replaces value) | `browser_type` |
| `browser.select(target, option)` | Pick a dropdown option | `browser_select_option` |
| `browser.hover(target)` | Hover | `browser_hover` |
| `browser.press(key)` | Press a key (Tab, Enter, Escape) | `browser_press_key` |
| `browser.scroll(dir)` | Scroll the page | `browser_press_key` PageDown / `browser_evaluate` |
| `browser.back()` / `browser.reload()` | History and refresh | `browser_navigate_back` / `browser_navigate` same URL |
| `browser.newTab(url)` | Second tab, same session | `browser_tabs` (new) |
| `browser.snapshot()` | Accessibility tree + visible text | `browser_snapshot` |
| `browser.screenshot(label)` | Save evidence image | `browser_take_screenshot` (filename = label) |
| `browser.console()` | Console errors and warnings | `browser_console_messages` |
| `browser.network()` | Failed or slow requests, with bodies | `browser_network_requests` |
| `browser.setNetwork(profile)` | `slow3g`, `offline`, `latency` | `tripwire net <profile>` |
| `a11y.scan()` | axe-core scan of current page | `tripwire a11y <url>` |
| `lang.check(lang, label, compareUrl)` | Sinhala (`si`) or Tamil (`ta`) check of the open page: text left in English, wrong script, clipped text, failed fonts, plus Gemini's native-speaker reading (wrong meaning, unnatural, not rendering) | `tripwire lang <url> --lang si --compare <english url>` |
| `layout.check(label)` | Controls a person cannot reach at this viewport (cut off, off-screen, covered) and sideways scroll | `tripwire layout <url> --viewport 375x812` |
| `perf.lighthouse(url)` | Lighthouse audit | `tripwire lighthouse <url>` |
| `api.request(method, url, body, headers)` | HTTP call, returns status, time, body | `tripwire http ... [--session NAME]` (log in once with `--session`, later calls with the same name are signed in; cookie values never print) |
| `crawl.sitemap(url, depth)` | Discover routes | `tripwire crawl <url>` |
| `rea.*` | REA recon tools (Recon agent only) | REA MCP tools |
| `git.diff(base, head)` / `git.files()` / `git.read(path)` | Read code and changes | `git` via shell, file Read tool |
| `findings.post(finding)` | Post or update a board entry | append a JSON line to `tripwire-runs/<run>/board.jsonl` |
| `evidence.attach(findingId, path)` | Link evidence to a finding | include path in the board entry |
| `test.saveCase(testCase)` | Save a passing flow for regression | write `tripwire-runs/cases/<name>.json` |

Lead-only tools: `plan.write`, `agent.spawn`, `agent.wait`, `agent.message`,
`agent.stop`, `agent.define`, `board.read`, `findings.review`, `coverage.update`,
`budget.status`, `run.compile`. The Lead has no browser tools; that is enforced
in code. In Mode A the Lead uses Claude Code's Agent tool to start sub-agents and
writes `plan.md` / `coverage.md`.

Sub-agents in App mode also have `agent.request` (ask the Lead for another agent)
and finish with `submit_result`. The Reviewer also has `findings.review`.

## Dialogs

A confirm, alert or prompt that an action opens is dismissed unless that
action passes `dialog: "accept"` (and `promptText` for a prompt). Every tool
result lists the dialogs it saw, so read them before deciding that a button
does nothing. In Mode A, Playwright MCP shows the open dialog and you answer
it with `browser_handle_dialog` (`accept: true` or `false`). With the
`tripwire a11y` / `layout` CLI, put `accept` right before the click:
`--do "check:5:00 pm;accept;click:Cancel selected slots"`; the output lists
every dialog and whether it was accepted. On production,
never accept a confirm or prompt; App mode refuses it in code.

## Browser engines

Only engines installed on the machine can be opened. `tripwire browsers`
lists them. A missing engine, or one that cannot start on this machine, means
those checks are Not run; it is never a bug in the product.

Service workers run only in Chromium. Firefox and WebKit block them so the
allowlist holds, so test offline and install (PWA) behavior in Chromium.

## Network guard

Every connection the browser opens goes through Tripwire's network guard,
including connections from workers and service workers. A request to an
origin outside the allowlist is stopped and shows as blocked in
`browser.network`. That is Tripwire protecting the run, not a bug in the
product. If the product depends on that outside service and breaks without
it (for example a checkout that needs a third-party script), post an
observation that names the outside origin, so the user can decide whether to
allow it.

## Locator advice

Prefer, in order: role + accessible name (`button "Pay now"`), label
(`textbox "Email"`), visible text, test id. Avoid CSS paths; they break and
make bad reproduction steps.
