# M5-05 — Message templates

**Tasks:** 5.5 (template override APIs + preview) done; 5.9 (template editor) partly. **Date:** 2026-11-10.

## 1. What it does
**Message templates** page (admin panel → Center): the owner or a center admin rewords six notices — *class cancelled*, *class moved*, *student absent*, *low attendance*, *monthly summary*, *announcement to a batch* — separately for English and Bangla. Click a placeholder chip (`{name}`, `{class}`, `{when}`, `{reason}` …) to insert it at the cursor, watch a live preview with sample values, Save, or "Back to the standard wording". The list marks which languages are customized. New notices use the wording at once, for both the email and the bell, and the delivery log shows the center's subject.

## 2. How it works
- Notify migration `0003_templates.sql` (`templates`: tenant, key, locale, subject, headline, message; unique per key + language; RLS).
- `email/templates.ts`: catalog (allowed placeholders per template, sample values, the standard starting text per language), validation (all three texts required, 150 / 120 / 2000 characters, only the template's own placeholders), `fillTemplate` (a placeholder without a value becomes empty; values are plain text).
- `email/content.ts` gained `classVars / attendanceVars / announcementVars` (the real values: names, localized date/time slots, Bangla digits, percentages).
- `fanOut()` loads the center's saved wording once per event (`loadOverrides`) and replaces subject, headline and message of the built-in content for that language; the button, portal link and anything not listed stay as built. The same replaced text goes to the bell. No row = built-in text, so nothing changes until an owner edits.
- API (`docs/api/API.md` §9j): `GET /notify/templates`, `PUT` / `DELETE /notify/templates/{key}/{locale}`, `POST …/preview`. Read: `tenant.settings.read`; change: `tenant.settings.update`.
- Important: the built-in wording stays in code; the "standard wording" the editor starts from is the same message written with placeholders (kept in `templates.ts`). If a built-in message changes, update its starting text too.

## 3. Tests
- `notify/test/inbox.test.ts` +6: list shape, save + validation (unknown placeholder, empty, too long, unknown key / language), preview (draft / saved / default), a sent notice uses the override for email and bell only in its language, another center unaffected, reset restores, empty placeholder. Notify total 96.
- Browser `scripts/e2e/templates.mjs` (17): standard text + preview, disabled Save, placeholder insertion, live preview, unknown placeholder refused, save, customized marker, the student's bell and the delivery log carry the new wording, Bangla separate, reset, phone layout. `announce` and `inbox` re-run green.

## 4. Not done yet
Templates for the other notices (substitute teacher, plan alerts, login codes, welcome mail), HTML / rich text and the email button text, SMS templates and length counter (MVP 2), a template change history in the audit log, per-recipient-role wording (student vs guardian), platform-wide default edits.
