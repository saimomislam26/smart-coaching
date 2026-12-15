// Video 8: the guardian's portal, with two children.
import { launch, scene, portalLogin, soft, sleep } from './lib.mjs';
const b = await launch();
await scene(b, '08-guardian-portal', async (v) => {
  const p = v.page; const nav = (k) => v.click(p.locator(`nav a[href="/guardian${k}"]`));
  await v.card('Guardian', 'Follow every child, pay fees, see attendance', 3200);
  await v.go('http://localhost:3200/login');
  await portalLogin(v, 'parent@smart-demo.example.test');
  await v.say('One sign-in for all children, even in different batches or centers.', 4000);
  await v.say('The menu: Overview, My children, Classes, Attendance, Fees and Account.', 4000);
  await soft(async () => { await nav('/children'); });
  await v.say('My children: a card for each child with class and batches.', 3800);
  await soft(async () => { await nav('/classes'); });
  await v.say('Classes of all children, 10 a page.', 3400);
  await soft(async () => { await nav('/attendance'); });
  await v.say('Attendance for each child on its own card: percentage and recent classes, 10 at a time. An absence also arrives as a notification.', 5600);
  await soft(async () => { await nav('/fees'); });
  await v.say('Fees of all children together, 5 bills a page. Apply a promo code if the center gave you one.', 5000);
  await soft(async () => { await v.type(p.getByPlaceholder('Promo code'), 'EID10'); await v.click(p.getByRole('button', { name: 'Apply' })); await sleep(1500); });
  await soft(async () => { await v.click(p.getByRole('button', { name: 'I have sent the money' }).first()); });
  await v.say('Paid by bKash, Nagad or Rocket? Enter the transaction ID. Until the center checks it, the bill shows “Being checked”.', 5400);
  await soft(async () => { await v.type('#fee-ref', 'BKFAM77665'); await v.click(p.getByRole('button', { name: 'Submit' })); await sleep(1500); });
  await soft(async () => { await v.click('button[aria-label="Switch language"]'); await sleep(1000); });
  await v.say('Bangla for the whole portal, with one tap.', 3000);
});
await b.close();
