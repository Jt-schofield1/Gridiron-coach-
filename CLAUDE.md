# Gridiron Coach

Football coaching platform (7th grade to varsity). Christmas 2026 gift for one coach. Must run at ~$0.
Targets: laptop (Chrome/Edge/Safari) AND iPad Safari. Touch-first: 44px min targets, pointer events (Apple Pencil), no hover-only UI.

## Stack
Vite 8 + React 19 + TS, Tailwind v4 (tokens in src/index.css map to CSS vars from src/theme/teamTheme.ts),
Motion (`motion/react`) for animation, Zustand, Dexie (local-first IndexedDB, src/data/db.ts), react-router v8.
Supabase (auth + RLS roles) and Cloudflare R2 come later as a sync layer; keep features working fully offline/local.

## Rules
- Shared play model: src/playbook/model.ts. Do not fork it; extend it compatibly. 2D editor, 3D sim, exports, film tags all read it.
- Colors: only use theme tokens (bg-surface, text-ink, bg-primary/text-on-primary, text-primary-text, text-muted...). Never hard-code team colors; contrast is guaranteed by the theme engine.
- Respect prefers-reduced-motion. Use `spring` from src/ui/kit.tsx.
- Licences: no Ultralytics/AGPL models, no Mixamo assets, no tldraw. CC0/MIT/Apache only.
- Tests: vitest for logic (`npx vitest run`), Playwright for e2e under e2e/. Screenshots go in docs/screenshots/.
- Each feature lives in its own folder under src/ (playbook/, sim3d/, film/, roster/, onboarding/) and exposes one route component.
