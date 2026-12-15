# M4-03 — Admin panel design pass (responsive + more engaging)

UI only; no API changes. Covers `frontends/admin-panel`.

## What changed
- **Sidebar**: grouped (Main / Teaching / People / Center), icon tiles, accent bar on the current page. One `<aside>`: sticky column from `md`, slide-in drawer with a menu button and backdrop on phones (closes on navigation / Esc). `components/sidebar.tsx`, `components/shell.tsx`.
- **Page header**: every page uses the same gradient banner (`.page-head`) with icon, title, subtitle and actions; actions go full-width on phones.
- **Lists** (students, teachers, batches, enrollments, users, branches, platform centers & plans): avatar + name + code, coloured status pills (`Pill`), seat-fill bar on batches, skeleton rows while loading, hover highlight. Below `md` every `.rtable` turns into stacked cards with labelled cells (`data-label`) and a dashed action row — no sideways scrolling.
- **Row actions**: the main actions stay visible; the rest move into a "⋯" menu (`components/ui/row-menu.tsx`) on batches and users.
- **Student detail**: profile header (avatar, ID, status), contact grid with icons, separate Guardians / Batches cards; the add-guardian form is folded away until asked for.
- **Filters**: `.filters` bar wraps and shares width on phones; inputs are 16 px on phones (no iOS zoom) and have a clear focus ring.
- **Primitives**: `Card` (soft shadow, optional lift), `Pill`, `Avatar`, `Button` (press feedback; a custom `h-*`/`px-*` now really replaces the default size — before, `h-8` was silently overridden by `h-11`).

## Tests
Browser tests updated for the folded guardian form and the "⋯" menus (`people.mjs`, `academic.mjs`, `admin-center.mjs`): people 45/45, academic 39/39, admin-center 32/32, schedule 33/33, bulk 29/29, attendance 28/28, plans-admin 24/24. `tsc` clean.

## Note
`SKIP_RESERVED_EMAIL=true` stays on in Notify: it only skips reserved test addresses (`@example.test` …) that can never receive mail; real addresses are always sent through EmailJS.
