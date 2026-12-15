# M0-06 — Design System & Website (task 0.12)

**Goal:** a calm, minimal, consistent look for both frontends, in Bangla and English, light and dark.

## Design principles
- **Minimal:** one accent colour (indigo), neutral warm greys, lots of whitespace, thin borders, no heavy shadows.
- **Tokens first:** every colour is a CSS variable in `app/globals.css` (`--bg`, `--surface`, `--border`, `--fg`, `--fg-muted`, `--accent`…). Dark mode only swaps the variables. Tailwind uses them as `bg-surface`, `text-muted`, `border-line`, `text-accent`.
- **Type:** Inter (Latin) + Noto Sans Bengali; Bangla gets a looser line height.
- **Accessible:** visible focus ring, semantic headings/landmarks, `aria-label` on toggles, reduced-motion respected, contrast-safe in both themes.
- **Mobile first:** layouts use responsive grids; admin sidebar becomes a scrolling tab row on phones.

## What each project has (separate copies — no shared package)
| Piece | Location |
|---|---|
| Tokens, theme, animations | `app/globals.css` |
| bn/en dictionary + `getT()` | `lib/i18n.ts` (language kept in a `locale` cookie, so server pages render in the right language) |
| UI primitives | `components/ui/{button,card,field,logo}.tsx` |
| Language + theme toggles | `components/toggles.tsx` (theme saved in `localStorage`, applied by an inline script before paint → no flash) |

## web-app (`:3200`)
- `/` landing: hero, features (6), how-it-works (4 steps), portals, call-to-action, footer.
- `/login` role picker (student / teacher / guardian) — button disabled until the Auth service (M1).
- `/student`, `/teacher`, `/guardian`: portal shells (`components/portal-page.tsx`).

## admin-panel (`:3100`)
- `/login` → `/center` and `/platform`: sidebar + top bar + stat tiles (`components/shell.tsx`), with a switch between center and platform areas. Data comes in later milestones.

## Add a new string / page
1. Add the key to **both** `en` and `bn` in `lib/i18n.ts` (the `bn` object is type-checked against `en`).
2. Use `const { t } = await getT();` in a server component.

## Verified
`pnpm typecheck` and `pnpm build` clean in both; every route returns 200; `Cookie: locale=bn` renders Bangla text and `<html lang="bn">`.

## Not done (deferred)
Storybook/Figma, tables/filters components (added with the first list screen in M2), real sign-in (M1).
