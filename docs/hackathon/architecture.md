# Tripwire QA on Gemini: architecture

DevFest Sri Lanka 2026, AI Kasthiram, track Future of Work. A picture version of this diagram is in
[architecture.svg](architecture.svg).

```mermaid
flowchart LR
  QA([QA tester gives a URL]) --> Lead

  subgraph Gemini["Gemini (Gemini API or Vertex AI)"]
    Pro["Gemini 3.1 Pro<br/>Lead, Skeptic, Reviewer,<br/>Recon, Exploratory,<br/>video witness, language judge"]
    Flash["Gemini 3.5 Flash<br/>testers and report writer"]
  end

  Lead["Lead<br/>plans, assigns, never tests"] --> Testers
  Lead --> ST["Sinhala and Tamil tester"]
  Testers["Testers<br/>smoke, functional, forms,<br/>end-to-end, a11y, API ..."] --> Tools
  ST --> Tools
  Tools["Guarded tools<br/>browser, API, axe, Lighthouse,<br/>layout check, lang check"] -- "allowlist, rate limit,<br/>kill switch" --> App[(Web app under test)]

  Testers -- "findings + screenshots + clips" --> Board[(Findings board)]
  ST -- "findings" --> Board
  Board --> Challenge

  subgraph Challenge["Challenge round: a serious bug must survive"]
    Sk["Skeptic attacks"] --> Def["Defender answers"]
    Def --> Rev["Reviewer re-runs and judges"]
    Rev --> Wit["Video witness:<br/>Gemini watches the clip,<br/>says if it shows the bug and when"]
  end

  Challenge --> Verdict["Verdict computed in code"]
  Verdict --> Report["Report: bugs with proof,<br/>Models at work,<br/>Time saved and Gemini cost"]

  Pro -.-> Lead
  Pro -.-> Challenge
  Pro -.-> ST
  Flash -.-> Testers
```

## What Gemini does, and why Gemini

| Job | Model | Why it needs Gemini |
|---|---|---|
| Plan the run, pick agents, decide when to stop | Gemini 3.1 Pro | Long context: the whole app map and board in one prompt. |
| Test pages through a real browser | Gemini 3.5 Flash | Fast and cheap enough to run many testers in parallel. |
| Attack and judge every serious bug | Gemini 3.1 Pro | A strong model checks the cheap model's work. |
| Watch each serious bug's video clip | Gemini 3.1 Pro | Native video understanding: it reads the clip itself and names the second the bug shows. |
| Read Sinhala and Tamil pages like a native speaker | Gemini 3.1 Pro | Strong Sinhala and Tamil, and it reads the screenshot too, so it sees broken letters and cut-off text. |
| Write the report | Gemini 3.5 Flash | Turns the board into a readable report. |

Code, not a model, decides what counts: the allowlist, the challenge rubric, the verdict and the time-saved
numbers are all computed in code from what the agents recorded.

## Where the data goes

- Runs, screenshots, clips and reports stay on the tester's computer as plain files.
- Only two kinds of traffic leave: requests to the site under test (allowlisted) and calls to Gemini.
- With Vertex AI the Gemini calls go through the team's own Google Cloud project and region.
