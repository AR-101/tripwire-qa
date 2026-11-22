# @tripwire/github

The GitHub side of Tripwire's pull request runs, on plain `fetch` with no SDK:

- **One PR comment**, found again by a hidden `<!-- tripwire-qa -->` marker and updated in place, so a PR never collects a pile of Tripwire comments.
- **A check run** named "Tripwire QA": in progress while the team tests, then completed. PASS and WARN complete as `success`; FAIL and INCOMPLETE as `failure`, so branch protection can block the merge.
- **Preview URLs** for a commit: the deployments API (Vercel and most hosts), commit statuses (Netlify) or the host bot's PR comment (Vercel, Netlify, Render).
- **The pull_request event** a workflow runs on (`GITHUB_EVENT_PATH`).

`GITHUB_API_URL` points it at GitHub Enterprise, or at the local stand-in in `src/fake.ts` that the tests and the PR lab use. The token is only ever sent to that API and never printed.

Screenshots are not embedded in the comment: a workflow token cannot host images, so the comment links to the workflow run, whose artifact holds the full report, bug files, screenshots and videos.
