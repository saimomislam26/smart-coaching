# M8-03 Role-based center home

- The center home gets a **Needs your attention** card (`overview-todo.tsx`). It asks who the person is (`/auth/me` permissions) and shows only the items they can act on: payments to check and forgive requests (can approve payments), attendance corrections (can update sessions), admissions to approve (can approve enrollments), and the five longest-overdue students (can read invoices). Accounts people see the money items first, academic people the school items first; owners see everything.
- The existing tiles already show "—" for what the person may not read, and the money card is hidden without fee access, so each role (owner, accounts manager, academic coordinator, receptionist, branch manager) gets a different home without separate pages. Branch-scoped staff see only their branches (the APIs scope them).
- No API change. Browser check: owner home shows the card (`#attention`).
- Not done: separate full-page dashboards per role; chart widgets.
