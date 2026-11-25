---
name: security
description: Check a project's security with Tripwire, by code alone. Use when the person says "check my project's security", "is my repo safe for AI tools", "check my MCP settings", "check my dependencies", "scan for planted instructions", or asks whether the AI tool files in a project can be trusted.
---

# Security check with Tripwire

Tripwire reads the project folder, not the running site. It needs no AI model and costs nothing.

1. Call `tripwire_status`. If the project is not set up, follow the `check` skill's setup step first.
2. Call `tripwire_check_security`.
   - Leave `dependencies` off unless the person asked about dependencies or agreed to it. With it
     on, package names and versions go to the public OSV database at api.osv.dev. Say so and ask.
3. Report in plain words: the verdict, then each finding worst first with its file and line.
   - Say which engine found it. "0security found the same" means two independent checks agree.
   - A finding marked as a wording rule is a hint to look, not proof.
   - Say what was not checked. The code itself is not reviewed by this check.
4. Offer to fix. Do not change anything unless the person asks.
   - Settings, permissions and hooks may be there on purpose. Ask before removing or tightening one.
   - A key found in a settings file must be revoked by its owner, not just deleted from the file.
     Say that plainly.
   - For a dependency, update the package that pulls it in, then run the project's tests.
5. After fixing, call `tripwire_check_security` again and say what changed.

Rules:
- Only report what the tool returned. Never add a finding of your own.
- Never print a key or token, even one the check found. It shows only the first characters.
- Never weaken a check to make a finding go away.
