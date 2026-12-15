// Video 2: the new owner sets the center up — rooms, a teacher, a batch, its weekly timetable, a student with a guardian, approval of the seat.
// Needs video 1 to have run (reads the center it created).
import { launch, scene, adminLogin, sleep } from './lib.mjs';
import { readFileSync } from 'node:fs';
const { slug, phone } = JSON.parse(readFileSync(process.env.VIDEO_OUT + '/../.created.json', 'utf8'));
const today = new Date(); const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
const wd = 0;   // Sunday: Friday is a closed day in Bangladesh, so a Friday routine would generate nothing
const b = await launch();
await scene(b, '02-owner-sets-up-the-center', async (v) => {
  const p = v.page;
  await v.card('Owner — setting up the center', 'Rooms, teachers, batches, timetable, students', 3000);
  await adminLogin(v, phone, { slug });
  await v.say('The left menu has every area of the center. Setup goes from top to bottom.', 3200);

  await v.menu('Academic');
  await v.say('Academic: levels, classes and subjects. Class 1–12 was created for us at sign-up.', 3800);
  await v.say('Add a room — the schedule uses rooms to stop two classes clashing.', 3000);
  await v.type(p.getByPlaceholder('Room name'), 'Room 1'); await v.type(p.getByPlaceholder('Seats'), '30');
  await v.click(p.getByRole('button', { name: 'Add room' }));
  await v.say('Room added.', 1800);

  await v.menu('Teachers');
  await v.say('Teachers: add each teacher with a name and mobile number.', 2800);
  await v.click(p.getByRole('button', { name: 'Add teacher' }).first());
  await v.type('#t-name', 'Anwar Hossain'); await v.type('#t-phone', '01911000111'); await v.type('#t-email', `anwar@${slug}.example.test`);
  await v.click(p.getByRole('button', { name: 'Save' }));
  await v.has('Anwar Hossain');
  await v.say('The teacher is listed. “Invite” sends them a code so they can sign in on their own portal.', 4200);

  await v.menu('Batches');
  await v.say('A batch is one group of students that meets on a routine, for example “Class 9 Morning”.', 3800);
  await v.click(p.getByRole('button', { name: 'New batch' }));
  await v.say('A short wizard: name and code first…', 2200);
  await v.type('#b-name', 'Class 9 Morning'); await v.type('#b-code', 'C9M');
  await v.click(p.getByRole('button', { name: 'Next' }));
  await v.say('…then the class and subjects…', 2200);
  await v.pick('#b-class', { label: 'Class 9' });
  await v.say('Tick the subjects this batch studies — a batch needs at least one.', 2800);
  await v.click(p.locator('input[type=checkbox]').first());
  await v.click(p.getByRole('button', { name: 'Next' }));
  await v.say('…then how it runs: place, seats and dates.', 2600);
  await v.pick('#b-mode', 'offline').catch(() => {});
  await v.type('#b-cap', '25'); await v.type('#b-start', ymd(today));
  await v.click(p.getByRole('button', { name: 'Create batch' }));
  await v.has('Class 9 Morning'); await sleep(900);
  await v.say('The batch exists. Now give it a weekly timetable.', 2800);
  await v.click(p.locator('tr', { hasText: 'Class 9 Morning' }).getByRole('button', { name: 'Schedule' }));
  await v.pick(p.getByLabel('Day', { exact: true }), String(wd));
  await v.type(p.getByLabel('From', { exact: true }).first(), '16:00'); await v.type(p.getByLabel('To', { exact: true }).first(), '17:30');
  await v.pick(p.getByLabel('Teacher', { exact: true }), { label: 'Anwar Hossain' }).catch(() => {});
  await v.pick(p.getByLabel('Room', { exact: true }), { label: 'Room 1' }).catch(() => {});
  await v.say('Day, time, teacher and room. The system warns if the teacher or room is already busy.', 4200);
  await v.click(p.getByRole('button', { name: 'Add weekly class' }));
  await v.click(p.getByRole('button', { name: 'Generate', exact: true }));
  await v.say('“Generate” turns the routine into real dated classes for the coming weeks.', 3400);

  await v.click(p.getByRole('button', { name: 'Close' }).first());
  await v.say('A new batch starts as a draft. Press “Open” so students can be admitted to it.', 3600);
  const brow = p.locator('tr', { hasText: 'Class 9 Morning' });
  if (await brow.locator('summary').count()) await v.click(brow.locator('summary'));
  await v.click(brow.getByRole('button', { name: 'Open', exact: true }));
  await sleep(1200);

  await v.menu('Schedule');
  await v.say('The Schedule shows every class in a week or month view. Click a class to move it, cancel it or find a substitute.', 4800);

  await v.menu('Students');
  await v.click(p.getByRole('button', { name: 'Add student' }).first());
  await v.say('A student comes with a guardian, so parents can follow progress from day one.', 3600);
  await v.type('#s-name', 'Rahim Uddin'); await v.type('#s-phone', '01712345678');
  await v.pick('#s-class', { label: 'Class 9' });
  await v.type('#g-name', 'Abul Uddin'); await v.type('#g-phone', '01712000111'); await v.type('#g-email', `abul@${slug}.example.test`);
  await v.click(p.getByRole('button', { name: 'Save' }));
  await v.has('Rahim Uddin');
  await v.say('The student gets an ID automatically. “Send login invite” gives student and guardian their own portals.', 4600);

  await v.menu('Enrollments');
  await v.click(p.getByRole('button', { name: 'New request' }));
  await v.say('Admission: choose the student and the batch…', 2400);
  await v.say('Type a few letters — the student is searched on the server, so it stays fast with thousands of students.', 3400);
  await v.type('#e-stu', 'Rahim'); await v.click(p.getByRole('option').first()); await v.pick('#e-bat', { index: 1 });
  await v.click(p.getByRole('button', { name: 'Send request' }));
  await v.say('…the request waits for approval, so seats and capacity stay under control.', 3600);
  await v.click(p.locator('tr', { hasText: 'Rahim Uddin' }).getByRole('button', { name: 'Approve' }));
  await v.has('Approved'); 
  await v.say('Approved — the student now has a seat and appears in the batch and its attendance sheet.', 4200);
  await v.menu('Overview').catch(() => {});
  await v.say('Back on the dashboard the numbers have moved: 1 student, 1 teacher, 1 batch. The center is ready for classes.', 5000);
});
await b.close();
