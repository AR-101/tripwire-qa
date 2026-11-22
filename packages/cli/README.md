# @tripwire/cli

The `tripwire` command: App mode runs, pull request runs, reports, tickets, and the commands Claude Code mode uses behind the scenes.

```bash
pnpm tripwire help
pnpm tripwire doctor
pnpm tripwire run --kind smoke
```

It runs from TypeScript source (Node 22.18 or newer strips the types), with one strict option parser in `src/args.ts`: a typo is an error with a suggestion, never a run that ignored what you asked.

Every command and option: [docs/cli.md](../../docs/cli.md).
