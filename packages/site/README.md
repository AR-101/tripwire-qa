# @tripwire/site

The marketing site: one static page whose hero replays a real Tripwire run on the dashboard's own QA Floor.

```bash
pnpm --filter @tripwire/site build      # writes packages/site/out
pnpm --filter @tripwire/site preview    # serves it on http://127.0.0.1:4711
```

- The floor and motion components come straight from `packages/web` (see the `paths` in `tsconfig.json`), so the site and the dashboard never drift apart.
- `replay/courtside.json` is made by `node packages/site/scripts/trim-run.mjs tripwire-runs/<run id>`. It keeps timings, agent types, tool names, costs and severities only. Bug titles, outputs, URLs and screenshots stay in the run folder.
- GitHub Pages: `.github/workflows/site.yml` builds with `SITE_BASE_PATH=/tripwire-qa`.
