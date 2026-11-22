# Courtside (demo target)

A small court booking app that Tripwire QA tests itself against. It has
sign-up, log in, courts, evening time slots, checkout with a simulated test
card, a bookings list, booking details and slot cancellation with refunds.

It contains **planted bugs** so you can measure how many Tripwire finds. The
answer key is in `ANSWERS.md`. Do not show that file to agents.

## Run it

```sh
node server.js            # or: pnpm --filter demo-target start
# open http://127.0.0.1:4100
```

No dependencies, Node 22+. Data lives in memory and resets on restart, or with
`POST /api/__reset`.

## Test accounts

| Role | Email | Password |
|---|---|---|
| Test User A | `usera@courtside.test` | `Courtside#A1` |
| Test User B | `userb@courtside.test` | `Courtside#B2` |

Payments are simulated. Test card `4242 4242 4242 4242`, any future expiry
(MM/YY), any CVC.

## Check the planted bugs are still there

```sh
node scripts/verify-bugs.mjs
```

Reproduces the server-side bugs over HTTP and prints PASS for each bug that
is still present (for maintainers only; agents never run this).
