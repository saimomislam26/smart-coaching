// Video 6: the teacher's own portal — one sidebar, one section at a time.
import { launch, scene, portalLogin, soft, sleep } from './lib.mjs';
const b = await launch();
await scene(b, '06-teacher-portal', async (v) => {
  const p = v.page; const nav = (k) => v.click(p.locator(`nav a[href="/teacher${k}"]`));
  await v.card('Teacher', 'Your classes, attendance and leave', 3000);
  await v.go('http://localhost:3200');
  await v.say('Teachers sign in on the website with the code they received from the center.', 3600);
  await portalLogin(v, 'teacher@smart-demo.example.test');
  await v.say('The teacher portal has a menu on the left: Overview, Classes, Take attendance, Leave and Account. One thing at a time.', 5200);
  await v.say('Overview: the next class, classes this week, your batches and today’s timetable.', 4200);
  await soft(async () => { await v.point('#glance', { hold: 900 }); });
  await soft(async () => { await nav('/classes'); });
  await v.say('Classes: everything coming up, 10 a page. Switch to 15 or 30 days, and use Next for more.', 5000);
  await soft(async () => { await v.click(p.getByRole('button', { name: '30 days' })); });
  await soft(async () => { await nav('/take'); });
  await v.say('Take attendance: check in when you arrive and check out when you leave — your own attendance record.', 5000);
  await soft(async () => { await v.click(p.getByRole('button', { name: 'Check in' })); });
  await soft(async () => { await v.click(p.getByRole('button', { name: 'Open' }).first()); await sleep(1200); });
  await v.say('Open a class and mark who is here. The list shows 10 names, then “Show more”. Absent students’ guardians are told automatically.', 5600);
  await soft(async () => { await v.click(p.getByRole('button', { name: 'Everyone else present' })); await v.click(p.getByRole('button', { name: 'Save', exact: true })); });
  await soft(async () => { await nav('/leave'); });
  await v.say('Leave: ask for days off with dates and a reason. The center approves it and your classes get a substitute.', 5000);
  await soft(async () => { await nav('/account'); });
  await v.say('Account: your details, your center, signed-in devices (sign out any you do not recognise) and change password.', 5200);
  await soft(async () => { await v.click('button[aria-label="Switch language"]'); await sleep(900); });
  await v.say('Everything is also available in Bangla with one tap.', 3200);
});
await b.close();
