# M3-04 — M3 leftovers: Excel upload, photos, teacher availability screen

## 1. Excel (.xlsx) import
The server still takes only CSV. The admin panel reads an `.xlsx` in the browser (`read-excel-file`, first sheet, `lib/spreadsheet.ts`) and sends the same CSV text to `POST /students|teachers/import`, so no server change and no spreadsheet code runs on the server. Handled on the way: real date cells → `2010-05-01`; a phone typed as a number loses its leading zero in Excel (`1712300101`) → `01712300101` for columns whose header contains `phone`/`mobile`; empty rows and other sheets are skipped. An old `.xls`, a broken or an empty workbook gets a clear message and nothing is queued. Fixture: `scripts/e2e/fixtures/students.xlsx`.

## 2. Student and teacher photos
Same signed-upload pipeline as the logo (bytes go straight to storage, never through the API), generalised in `FilesService` (`TARGET` table: where a ready file is attached) with migration `0009_photos.sql` (`files.ref_id`, `students.photo_file_id`, `teachers.photo_file_id`, new purposes). Six endpoints (`POST /students|teachers/{id}/photo` → `…/photo/complete`, `DELETE …/photo`), permission `students.student.update` / `teachers.teacher.update`; the person must be a live record of the caller's center (RLS-scoped, `404` otherwise); a file reserved for another person or kind cannot be completed here; replacing a photo removes the old object. `GET /students/{id}`, `/teachers/{id}` and `/guardian/children/{id}` return `photo_url` as a short-lived signed link (lists do not sign every row). Admin panel: round photo with add / change / remove in the student panel and the teacher edit form.

## 3. Teacher availability editor
The teacher edit/add form now has a week grid (Saturday first, as in Bangladesh): any number of time slots per day, end must be after start (checked before sending). On edit it is only sent when changed, so saving other fields never rewrites it. Stored through the existing `availability` field of the teacher API.

## 4. API docs / tests
`endpoints.mjs`: 6 new endpoints → 160. Core `photos.test.ts` (6): upload/replace/remove, teacher, bad type / size / missing / mismatch, cross-person and cross-kind files, other center's records and per-kind permission, guardian sees the photo; `isolation.test.ts` covers the new routes. Browser: `people.mjs` 45 checks (photo upload with the fake Cloudinary, availability editing incl. validation), `bulk.mjs` 29 checks (real `.xlsx`, broken file, wrong type).
