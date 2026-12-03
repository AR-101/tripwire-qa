# Hand-testing times

How long a practiced manual tester takes for each check Tripwire's agents do. Every report ends with a
"Time saved" section that counts the checks a run actually did (from its step log, its evidence and its
board), multiplies each by the minutes below and sets the total against the time Tripwire took.

These are Tripwire's own estimates for one tester working by hand in a browser, with a notes file and a
screenshot tool open. They are meant to be conservative. They are not a measurement of your team: edit the
minutes to match how your testers work, and the next report uses your numbers. A project can keep its own
copy at `playbooks/hand-testing-times.md` in its root.

Only rows in the table below are read. Keep the four columns.

| Check | Minutes by hand | What is counted | Why that long |
|---|---|---|---|
| page | 1 | each page an agent loaded (open, go to, reload) | Load the page, wait, look at it, note what you saw. |
| action | 0.5 | each click, fill, select, key press, hover or scroll | Do it, then check what happened. |
| look | 0.25 | each read of the page's structure, console or network log | Open dev tools and read one panel. |
| screenshot | 1 | each screenshot saved as evidence | Capture, crop, name and file it. |
| api-call | 3 | each API request | Set up the call in an API client, send it, read the response. |
| a11y | 20 | each accessibility scan of a page state | Walk one page state through a WCAG checklist by hand. |
| layout | 5 | each layout check at one screen size | Resize, scroll the page, look for clipped or unreachable controls. |
| language | 20 | each Sinhala or Tamil page check | Read the page against the English one, check fonts and clipping. |
| performance | 10 | each Lighthouse audit | Run the audit, read the scores and the slow items. |
| crawl | 15 | each crawl of the site's links | Click through the site to list its pages. |
| second-engine | 10 | each journey replayed in a second test engine | Run the same journey again in a second tool. |
| bug-report | 15 | each finding filed | Write steps, expected and actual, attach evidence. |
| re-check | 10 | each finding reviewed, attacked or judged again | Reproduce it again from a clean start before reporting it. |
| clip | 8 | each bug video clip | Record the reproduction, trim it, attach it. |
| plan | 30 | the test plan | Read the product, list features and risks, decide what to test. |
| report | 30 | the run report | Summarise the run for the team. |
