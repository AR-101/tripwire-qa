---
name: check
description: Check a site with Tripwire and say what is broken. Use when the person says "check my site", "run Tripwire", "is anything broken", "test my site", "find broken links" or asks whether Tripwire is connected.
---

# Check the site with Tripwire

Tripwire's tools come from this plugin's connector. They are named `tripwire_status`,
`tripwire_setup`, `tripwire_check_site`, `tripwire_list_bugs`, `tripwire_get_bug`,
`tripwire_fix_prompt`, `tripwire_report` and `tripwire_replay_journeys`.

1. Call `tripwire_status`.
   - If it says Tripwire is still installing, tell the person it is a one-time step of a few
     minutes and try again shortly. Do not work around it.
   - If it says the project is not set up, ask the person which address to test. It must be
     their local or staging site, never the live one. Then call `tripwire_setup` with it.
     If the address is not on this computer, `tripwire_setup` refuses: pass its message on,
     because allowing an address on the internet is the owner's decision, not yours.
2. Make sure the site is running at that address. If it is not, ask the person to start it,
   or start the project's dev server if they have asked you to.
3. Call `tripwire_check_site`. It takes one to three minutes.
4. Report in plain words: the verdict, how many pages and links were checked, then each
   finding with its severity and page, worst first. Say what was not checked.
5. Offer to fix what it found. Do not start fixing unless the person asked for that.

Rules:
- Only report what the tools returned. Never add a bug you did not get from Tripwire.
- Tripwire only opens addresses the project allows. Never edit `tripwire.config.ts` to add
  an address yourself. Tell the person which line to add.
- The quick check looks, it does not use the product. Forms, sign-in and buying are not
  covered. Say so when it matters.
