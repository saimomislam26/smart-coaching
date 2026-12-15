# M8-02 Fees-due tile on the student and guardian home

- The summary tiles at the top of the student and guardian portals now include **Fees due** (total owed, from `GET /billing/me/fees`), amber when something is owed, green when nothing is. It replaces the "centers" tile for students and the "children" tile for guardians (children are listed just below). Teachers keep their tiles.
- Already on these portals: next class, classes in 7/15/30 days, attendance average, schedule, attendance panel, fees panel, notices bell. So this closes the main gap of task 8.5 for students and guardians; teachers' and the role-based staff homes (8.6) remain.
- Owner decision (this session): proration for students who join mid-month is **not** built now; it goes to the next MVP.
- Code: `portal-home.tsx`, i18n `me.pv.tiles`. Checked in a browser on a phone-size screen (no sideways scroll, no errors). No API change.
