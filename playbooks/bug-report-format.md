# Bug Report Format

Every confirmed bug is stored and exported in this exact shape. Agents fill
the fields on the findings board; Tripwire renders `bugs/<id>.md`, the HTML
report and the PDF from the board, plus the Fix guide the Report agent writes. Keep titles specific and written
from the user's point of view: what is wrong, where, under what condition.

```markdown
## [F-042] Checkout total adds city tax twice for stays over 3 nights

**Severity:** High   **Priority:** P1   **Status:** New
**Found by:** End-to-End Agent   **Reviewed by:** Reviewer Agent
**Reproduced:** Yes (2/2)
**Environment:** Staging, Chromium 131, 1440x900, PR #42 (feature/city-tax)

### Steps to reproduce
1. Log in as test user A
2. Search Colombo, 4 nights from next Friday, 2 guests
3. Choose "Harbour View Room" at USD 100 per night
4. Open the checkout summary

### Expected result
Room USD 400, city tax USD 16, total USD 416

### Actual result
Room USD 400, city tax USD 16, total USD 432 (tax counted twice)

### Evidence
- screenshot: checkout-summary-4-nights.png
- video: clips/F-042.webm (trimmed to the reproduction)
- network: GET /api/quote returned total 416 and cityTax 16

### Likely cause (from Change Impact)
`components/QuoteSummary.tsx` changed in this PR and now adds `cityTax` to a total that already includes it.

### Fix guide
**Where to look:** `components/QuoteSummary.tsx`, total line (confidence: high)
**Why:** the API total already includes tax (416), and the page shows 432,
which is 416 + 16.
**Suggested change:** render `quote.total` as sent instead of
`quote.total + quote.cityTax`.
**Retest:** 3-night stay (no city tax rule change) and 4-night stay, both
totals should match the API quote.
```

## Field rules

| Field | Rule |
|---|---|
| ID | The findings board id (`F-` + 3 digits), so the board, the bug file, the report and the dashboard share one id. Never reused |
| Title | Under 90 characters, no "bug" or "issue" in it, no blame |
| Severity / Priority | From the shared guide; both always present |
| Status | `New` from agents; `Confirmed`, `Not a bug`, `Fixed` from humans |
| Found by / Reviewed by | Agent display names |
| Reproduced | `Yes (2/2)`, `Intermittent (1/2)`, or `No` with reason |
| Environment | Env, browser + version, viewport, build or PR |
| Steps | Numbered, one action each, using visible labels, starting from a known state |
| Expected / Actual | One or two sentences each, concrete values |
| Evidence | At least one item; videos trimmed to the reproduction |
| Likely cause | Only from Change Impact or code reading; omit if neither |
| Fix guide | Every bug has one. Point at code or network evidence when there is some; with none, name the page or endpoint and say confidence low. Never guess file names. Always give confidence (low, medium, high) |

## Writing tips
- Write steps a developer can follow without asking you anything.
- Use the test account role ("test user A"), never the password.
- Quote exact UI text in quotes: button "Pay now".
- Put numbers in Expected and Actual whenever there are numbers.
- One bug per report. If two things are wrong, file two.
