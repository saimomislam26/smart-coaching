// Offline attendance (M8): marks waiting on the device show a strip, stay while there is no internet, and are sent (or reported as refused) when it is back.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. Uses a made-up class id, so the server refuses it and nothing is saved.
import { chromium } from 'playwright-core';
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }); const pg = await ctx.newPage(); const errors = []; pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto('http://localhost:3100/login'); await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
  await pg.waitForLoadState('networkidle'); await ctx.setOffline(true);
  await pg.evaluate(() => localStorage.setItem('sc-att-queue', JSON.stringify([{ sessionId: '00000000-0000-4000-8000-000000000001', marks: [{ student_id: '00000000-0000-4000-8000-000000000002', status: 'present' }], at: new Date().toISOString() }])));
  await pg.evaluate(() => window.dispatchEvent(new Event('sc-att-queued')));
  check('a waiting sheet shows the strip while offline', await pg.locator('#offline-strip').getByText('waiting on this device').waitFor({ timeout: 8000 }).then(() => true, () => false));
  await ctx.setOffline(false);
  await pg.evaluate(() => window.dispatchEvent(new Event('online')));
  check('when the internet is back it is sent (here refused: unknown class) and reported', await pg.locator('#offline-strip').getByText(/could not be sent|were sent/).waitFor({ timeout: 10000 }).then(() => true, () => false));
  check('the device queue is empty afterwards', (await pg.evaluate(() => localStorage.getItem('sc-att-queue'))) === null);
  const sw = await pg.evaluate(() => fetch('/sw.js').then((r) => r.status)); const mf = await pg.evaluate(() => fetch('/manifest.webmanifest').then((r) => r.status));
  check('the app can be installed (manifest + service worker files)', sw === 200 && mf === 200, `${sw}/${mf}`);
  check('no script errors', errors.length === 0, errors.join('|'));
} finally { await browser.close(); }
const bad = results.filter((r) => !r).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
