// Video 7: the student's portal.
import { launch, scene, portalLogin, soft, sleep } from './lib.mjs';
const b = await launch();
await scene(b, '07-student-portal', async (v) => {
  const p = v.page; const nav = (k) => v.click(p.locator(`nav a[href="/student${k}"]`));
  await v.card('Student', 'Classes, attendance and fees', 3000);
  await v.go('http://localhost:3200/login');
  await v.say('A student gets an invitation code from the center, sets a password, and signs in here.', 4200);
  await portalLogin(v, 'student@smart-demo.example.test');
  await v.say('The student portal has its own menu: Overview, Classes, Attendance, Fees and Account.', 4400);
  await v.say('Overview: next class, attendance and fees due at a glance, with the next five classes.', 4400);
  await soft(async () => { await v.point('#glance', { hold: 900 }); });
  await soft(async () => { await nav('/classes'); });
  await v.say('Classes: 10 a page, for the next 7, 15 or 30 days, with teacher and room.', 4400);
  await soft(async () => { await v.click(p.getByRole('button', { name: '30 days' })); });
  await soft(async () => { await nav('/attendance'); });
  await v.say('Attendance: the percentage for the period, and the classes 10 at a time — present, late or absent.', 5000);
  await soft(async () => { await nav('/fees'); });
  await v.say('Fees: bills and payments, 5 a page. The amount due covers every open bill, not just this page.', 5000);
  await soft(async () => { await v.click(p.getByRole('button', { name: 'I have sent the money' }).first()); });
  await v.say('Sent money by bKash? Enter the transaction ID. The center checks it and you get a receipt.', 4800);
  await soft(async () => { await v.type('#fee-ref', 'BKDEMO55555'); await v.click(p.getByRole('button', { name: 'Submit' })); await sleep(1500); });
  await soft(async () => { await v.click(p.locator('button[aria-label="Notifications"], button[aria-label="নোটিফিকেশন"]').first()); await sleep(1500); });
  await v.say('The bell lists notices from the center: announcements, payment confirmations and reminders.', 4400);
  await soft(async () => { await nav('/account'); });
  await v.say('Account: your details, devices and password.', 3000);
});
await b.close();
