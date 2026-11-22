# Releasing

How to cut a Tripwire QA release. Versions follow semantic versioning and tags look like `vX.Y.Z`.

## Release checklist

1. **Version.** Set the same version in every `package.json`:
   - `package.json`
   - `packages/cli/package.json` (this is what `tripwire --version` prints)
   - `packages/core/package.json`
   - `packages/github/package.json`
   - `packages/jira/package.json`
   - `packages/web/package.json`
   - `packages/site/package.json`
2. **Changelog.** Add a `## [X.Y.Z] - YYYY-MM-DD` entry to `CHANGELOG.md` and a link for it at the
   bottom of the file.
3. **Regenerate the generated docs** and commit what changed:
   ```sh
   node scripts/third-party-notices.mjs   # THIRD_PARTY_NOTICES.md
   node scripts/gen-cli-docs.mjs          # docs/cli.md
   node scripts/cost-guide.mjs            # docs/cost-guide.md
   pnpm sync-agents                       # .claude/agents/tripwire-*.md
   ```
   Read the "Licences to review" section of `THIRD_PARTY_NOTICES.md`. A new entry there needs a
   decision before the release.
   If prices changed, update `packages/core/src/llm/pricing.ts` first. If you measured new runs,
   update the `FULL` and `SMOKE` constants in `scripts/cost-guide.mjs`.
4. **Checks.**
   ```sh
   pnpm install --frozen-lockfile
   pnpm typecheck
   pnpm check:playbooks
   pnpm test
   ```
5. **Secret scan.** The same scan CI runs, over the full history:
   ```sh
   docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.24.3 detect --source /repo --redact --no-banner
   ```
   Also look at `git status` and confirm that no `.env`, `tripwire-runs/`, `.tripwire/` or evidence
   files are staged.
6. **Em dashes.** `grep -rnP "\x{2014}" --include="*.md" . --exclude-dir=node_modules` should print
   nothing for the docs and playbooks.
7. **Commit, tag and push.**
   ```sh
   git commit -am "Release vX.Y.Z"
   git tag vX.Y.Z
   git push origin main vX.Y.Z
   ```
8. **Action tag.** `examples/github/tripwire.yml` pins the action to a moving major tag (`@v0`). Move
   that tag to the new release so users on it get the update:
   ```sh
   git tag -f v0 vX.Y.Z
   git push -f origin v0
   ```
9. **GitHub release.** Create a release from the tag and paste the changelog entry.
10. Confirm that CI is green on the tag and, if the site changed, that the Site workflow deployed.

## Before the first push

### Repository links

The repository lives at `AR-101/tripwire-qa`. If it ever moves, search for that string and update the README, SECURITY.md, CHANGELOG.md, the issue template config, the docs, `examples/github/tripwire.yml` and `packages/site/components/site.ts`.

### GitHub settings to switch on

- **Pages.** Settings > Pages > Build and deployment > Source: **GitHub Actions**. The Site workflow
  fails at the deploy step until this is set.
- **Private vulnerability reporting.** Settings > Code security > Private vulnerability reporting:
  **Enable**. `SECURITY.md` tells people to use it, so it must be on before the repository is
  public.
- **Branch protection for `main`** (recommended). Require the CI jobs `check` and `secrets` to pass
  before merging.
- **Actions permissions.** The workflows ask for the least they need (`contents: read`, and
  `pages: write` with `id-token: write` for the deploy job only). No repository secrets are needed
  for CI or the site.

### Last look

- `git log` and the gitleaks scan are clean. The repository has never held a real `.env`.
- `LICENSE` says MIT, copyright 2026 AR Designs.
- The README links to `CONTRIBUTING.md`, `SECURITY.md`, `docs/cli.md` and `docs/cost-guide.md`.
