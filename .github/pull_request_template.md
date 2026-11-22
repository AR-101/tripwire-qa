## What this changes

<!-- What changed and why. Link the issue if there is one. -->

## How it was tested

<!-- Commands you ran, or what you checked by hand. -->

## Checklist

- [ ] `pnpm test` passes, with no API keys needed
- [ ] `pnpm typecheck` passes
- [ ] If playbooks changed: `pnpm check:playbooks` passes
- [ ] If playbooks changed: ran `pnpm sync-agents` and committed the result
- [ ] No secrets, `.env` files, run folders (`tripwire-runs/`, `.tripwire/`) or client data in the diff
- [ ] Docs updated where behaviour changed (CLI help changes: `node scripts/gen-cli-docs.mjs`)
- [ ] No em dashes in docs, playbooks or UI copy
