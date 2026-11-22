# Tripwire brand kit

**Idea.** A tripwire is a thin, taut line that tells you the moment something
crosses it. Tripwire QA is that line stretched across your product: quiet when
all is well, loud and precise when a bug trips it.

## Logo
| File | Use |
|---|---|
| `logo/mark.svg` | App icon, favicon, avatar |
| `logo/mark-mono.svg` | One colour, inherits `currentColor` |
| `logo/wordmark.svg` | Light backgrounds |
| `logo/wordmark-dark.svg` | Dark backgrounds |

The mark: two posts, a taut amber line with a notch where it was tripped, and a
spark below. Keep clear space equal to one post width on every side. Do not
rotate, recolour the line to anything but amber or mono, or add effects.

## Colour
- **Tripwire amber** `#FF9F1C`: the line, primary actions, focus rings.
- **Signal cyan** `#22C7F0`: assignments and handoffs between agents.
- **Status**: pass `#22C55E`, fail `#EF4444`, needs review / warn `#EAB308`,
  not run `#8A93A3`, blocked `#A855F7`.
- **Severity**: Critical `#DC2626`, High `#F97316`, Medium `#EAB308`, Low `#64748B`.
- Dark theme is the default (`#090B0F` canvas). Light theme is warm paper `#F6F4EF`.

## Type
Poppins 600/700 for headings and big numbers. Figtree 400/500 for body and UI.
JetBrains Mono for logs, selectors and code.

## Motion
Motion is part of the brand: springs, squash and overshoot, impact bursts when
a bug is confirmed. Every animation has a reduced-motion fallback.
Spring presets and durations live in `tokens/tokens.json`.

## Voice
Plain, direct, a little playful. Short sentences. No em dashes.
Say what happened and what to do next: "Pay button made two bookings. Fix
before release."
