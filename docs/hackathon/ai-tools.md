# AI tools used to build Tripwire QA

The rules ask for every AI tool used to build the project. These are all of them.

| Tool | What it did |
|---|---|
| **Claude Code** (Anthropic) | Main coding tool. Wrote and tested most of Tripwire: the agent team, the challenge round, the reports, and for DevFest the Gemini team defaults, the Vertex AI option, the video witness, the Sinhala and Tamil tester and the time-saved section. It also wrote this submission kit. |
| **Google Antigravity** | Built the Sinhala and Tamil pages of the demo booking app, with the planted language bugs the new tester has to find. Screenshot: [antigravity-screenshot.png](antigravity-screenshot.png). |
| **Gemini** (Google) | Runs inside Tripwire as the default model for every agent: Gemini 3.1 Pro for the Lead, Skeptic, Reviewer, video witness and language judge, Gemini 3.5 Flash for the testers and the report writer. Reached through the Gemini API (AI Studio) or Vertex AI. |

Tripwire can also run on other model providers (Anthropic, OpenAI, xAI, local models through Ollama). For this
entry Gemini is the default and the one used in the demo.
