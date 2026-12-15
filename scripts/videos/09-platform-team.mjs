// Video 9: the platform team — centers, plans.
import { launch, scene, adminLogin, soft, sleep } from './lib.mjs';
const b = await launch();
await scene(b, '09-platform-team', async (v) => {
  const p = v.page;
  await v.card('Platform team', 'Centers, plans and subscriptions', 3000);
  await adminLogin(v, 'admin@smartcoaching.local', { pw: 'Admin12345' });
  await v.say('The platform team’s own area: /platform. No center code is needed.', 3600);
  await v.say('Overview: how many centers, how many are waiting for approval, and the plan split.', 4200);
  await v.menu('Centers');
  await v.say('All centers with their status: pending, active or suspended.', 3600);
  await soft(async () => { await v.type(p.getByPlaceholder(/Search/).first(), 'smart'); await sleep(1500); });
  await soft(async () => { await v.click(p.getByText('Smart Demo Academy').first()); });
  await v.say('The center page: owner, plan, usage against the plan limits, and the actions Suspend / Reactivate.', 5200);
  await v.menu('Plans').catch(() => {});
  await v.say('Plans: price, student and teacher limits and which features each plan includes. A change applies to every center on that plan at once.', 6000);
});
await b.close();
