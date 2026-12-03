# Design language: "Whiteboard meets broadcast"

Grounded in the coach's real world: the whiteboard play diagram, field paint (yard lines, hashes),
jersey tackle-twill numerals, and the TV broadcast score bug. No generic SaaS cards.

## Tokens
- Colors: ONLY theme tokens from src/index.css (team colors + tinted neutrals, contrast-guaranteed).
  `bg` = whiteboard, `ink` = marker black (tinted by team hue), team primary/secondary = slabs.
- Type: Archivo Variable for everything. Display = `font-display` (Archivo, width 62%, weight 800, tight tracking).
  Body = Archivo width 100. Numbers/stats = `font-jersey` (Archivo 75% width, 900). Graduate (`font-collegiate`) only on jersey artwork. No other faces.
  No all-caps eyebrow labels, no middle-dot meta strings, no monospace labels, no arrows appended to buttons.
- Shape: 3px radius max. Hierarchy shows through the `cut` corner (clip-path notch, like a numeral patch)
  on primary surfaces only; secondary surfaces are plain panels; lists are rows split by `hash-rule` dividers.
- Slant: primary actions and active states are parallelograms (`Slab`, skewX -12deg, text unskewed),
  echoing broadcast graphics. Use for primary CTA and active nav/toggle only.

## Motion
- One signature moment per flow: the diagonal `Wipe` (team-color slabs sweep across, ~600ms)
  for onboarding steps, entering the app, and opening a play.
  Moving between screens plays the stinger (src/app/Shell.tsx): one team-color slab sweeps the content column and
  the new screen is revealed behind its slanted edge, the same cut the onboarding steps use. Each screen opens at the top.
  Everything else answers a user action
  (shared-layout pill that slides between toggles, sheet that rises, list reorder).
- No fade-up-on-load for every section. No hover lift on every card.
- Springs from `spring` in src/ui/kit.tsx. prefers-reduced-motion: wipes become a 120ms crossfade.

## Components (src/ui/kit.tsx)
Slab (primary CTA), Button (secondary/ghost), Panel (+ `cut`), Toggle/Segmented (sliding slanted pill),
Jersey (number tag), HashRule (divider), FieldProgress (sequence progress as a ball moving downfield),
Wipe (step transition, opening a play), Toast (feedback after an action, at most one action such as Undo),
`pageCls`/`titleCls` (every top-level screen shares one column and title size).
Alerts and availability tags are ink (`bg-ink text-bg`, `.status-tag`), never the team's second color: it is often white.
Soft grey blur shadows are out; use `.slab-shadow` (hard offset) where something floats.
