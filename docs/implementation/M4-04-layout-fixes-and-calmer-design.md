# M4-04 — Layout fixes and a calmer design (admin panel + website)

Date: 2026-12-09

## Found with a scan, not by eye
A script (`scripts/e2e/layout-scan.mjs`) opens every admin page (and the website / portals with `web-scan.mjs`) at 320, 390, 768 and 1280 px, in English and Bangla, clicks the tabs and "Add" buttons, and reports any field or button that overlaps another or sits outside the screen.

Real problems it found and that are fixed:
- Academic → Classes: the Subjects / Delete buttons were off the screen on every width (a table that scrolled sideways). Now a wrapping list.
- Tables on tablets (768–1023 px) kept their action buttons beyond the screen edge; they now become cards up to 1023 px.
- Attendance (320 px, Bangla): grid items refused to shrink, stretching the page; the note field and tables now fit or scroll inside themselves.
- Website header at 320 px: "Sign in" was pushed off the screen (a `hidden` class lost to `inline-flex`); the portal center cards were wider than the screen.
- A general rule `:where(main .grid > *) { min-width: 0 }` stops grid children from stretching the page; `min-w-*` classes still win.

## Calmer design
- Page titles are a plain heading with a hairline, not a big gradient card.
- Sidebar: smaller items; the icon chip only shows on the current page.
- Empty lists show a calm dashed note.
- Academic: levels / groups and subjects / rooms sit side by side on wide screens.
- Overview: the plan is a short summary; "Included in your plan" and who is told about it fold away.

## Also
Online payment screens are hidden for now (see M7-01).
