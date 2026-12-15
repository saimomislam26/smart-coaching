// Video 3: the owner's day on the Smart Demo Academy data — dashboard, today's attendance, announcement, reports.
import { launch, scene, adminLogin, soft, sleep } from './lib.mjs';
const b = await launch();
await scene(b, '03-owner-daily-work', async (v) => {
  const p = v.page;
  await v.card('Owner — a normal day', 'Dashboard, attendance, announcements and reports', 3000);
  await adminLogin(v, '01800000001');
  await v.say('Sign in with the mobile number, the password and your center code.', 2800);
  await v.say('The dashboard answers “what needs me today?”: people, batches, classes today and this month’s money.', 4800);
  await soft(async () => { await v.point('#glance, main section', { hold: 900 }); });
  await v.say('Cards under “Needs your attention” list payments to check, forgive requests, attendance corrections and admissions waiting.', 5200);

  await v.menu('Schedule');
  await v.say('The Schedule is a week or month calendar of every class. Change the batch filter to see one group.', 4200);
  await soft(async () => { await v.click(p.getByRole('button', { name: 'Month' })); await v.say('Month view.', 1600); await v.click(p.getByRole('button', { name: 'Week' })); });
  await v.say('Click a class to take attendance, move it, cancel it or assign a substitute teacher.', 4200);
  await soft(async () => { await v.click(p.locator('button').filter({ hasText: /Class|Math|Physics|English|Chem/ }).first()); await sleep(900); });
  await v.say('Each student has a status. “Everyone else present” fills the rest in one click, then save.', 4600);
  await soft(async () => { await v.click(p.getByRole('button', { name: 'Mark everyone not yet marked as present' })); await v.click(p.getByRole('button', { name: 'Save attendance' })); });
  await v.say('Guardians are notified automatically when a child is absent.', 3400);

  await v.menu('Attendance');
  await v.say('The Attendance area: scan a student’s QR card at the door, correct mistakes, print monthly reports, and track teachers.', 5200);
  await soft(async () => { await v.click('#att-tab-reports'); await v.pick('#rep-batch', { index: 1 }); await v.click(p.getByRole('button', { name: 'Show', exact: true })); });
  await v.say('Reports can be downloaded as CSV, Excel or PDF for the whole center or one batch.', 4200);
  await soft(async () => { await v.click('#att-tab-teachers'); });
  await v.say('Teacher attendance and leave requests live here too.', 3000);

  await v.menu('Batches');
  await v.say('Back to batches: open a batch menu to announce something to every student and guardian in it.', 4400);
  await soft(async () => {
    const row = p.locator('tr').nth(1); await v.click(row.locator('summary')); await v.click(row.getByRole('button', { name: 'Announce' }));
    await v.type('#ann-title', 'Model test on Friday'); await v.type('#ann-message', 'Please bring your calculator. Class starts at 10:00.');
    await v.click('#ann-send'); await sleep(1200);
  });
  await v.say('The message goes to the in-app bell, email and SMS (where the person allowed it). The Delivery log shows what reached whom.', 5200);
  await v.menu('Delivery log');
  await v.say('Every message, its channel and whether it was delivered or failed.', 3600);
});
await b.close();
