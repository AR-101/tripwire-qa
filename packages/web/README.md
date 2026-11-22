# @tripwire/web

The Tripwire QA dashboard (App mode): projects, live runs on the QA Floor, replay, reports, tickets and settings.

- Start it from the repo root: `pnpm dashboard`, then open http://127.0.0.1:4700. It listens on this computer only.
- `server.ts` is the entry point. `engine/` runs the team and serves `/api/*`; `app/` and `components/` are the UI.
- Its state (a SQLite file and the key that encrypts saved secrets) lives in `.tripwire/` at the repo root.

A tour of every screen: [docs/dashboard.md](../../docs/dashboard.md).
