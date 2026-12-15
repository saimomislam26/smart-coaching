// Needs the Docker stack with the demo data (demo owner 01700000001, nila@example.test, guardian@example.test) and playwright-core. Set CHROME to the browser path; LOC=bn, WIDTHS=320,390 and OUT are optional.
// Opens pages at phone / tablet / desktop widths; reports overlapping or overflowing controls; takes screenshots.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const OUT = process.env.OUT ?? '../shots'; mkdirSync(OUT, { recursive: true });
const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200';
const WIDTHS = (process.env.WIDTHS ?? '390,768,1280').split(',').map(Number);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const adminPages = ['', '/batches', '/schedule', '/attendance', '/academic', '/students', '/enrollments', '/teachers', '/users', '/roles', '/billing', '/fees', '/profile', '/branches', '/settings', '/audit', '/templates', '/deliveries'];
const scan = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden],dialog:not([open]),aside,details:not([open])'); };
  const els = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),select,textarea,button,a[class*=rounded-full]')].filter(vis);
  const bad = []; const W = document.documentElement.clientWidth;
  const name = (e) => (e.id ? '#' + e.id : '') + (e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.textContent || e.name || '').trim().slice(0, 24);
  for (const e of els) { const r = e.getBoundingClientRect(); if (r.right > W + 1 || r.left < -1) bad.push(`outside screen: ${e.tagName} ${name(e)} (${Math.round(r.left)}..${Math.round(r.right)} of ${W})`); }
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j]; if (a.contains(b) || b.contains(a)) continue;
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    if (w > 3 && h > 3) bad.push(`overlap: ${a.tagName} ${name(a)}  ×  ${b.tagName} ${name(b)}`);
  }
  if (document.documentElement.scrollWidth > W + 1) bad.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${W})`);
  return bad;
};
const report = {};
const go = async (p, path) => {
  const href = '/center' + path;
  const link = p.locator('aside a[href="' + href + '"]').first();
  if ((p.viewportSize()?.width ?? 1280) < 768 && path !== '__none') { await p.locator('button[aria-expanded]').first().click().catch(() => {}); await p.waitForTimeout(350); }
  await p.locator('aside a[href="' + href + '"]').first().click({ timeout: 8000 }).catch(async () => { await p.goto(ADMIN + href); });
  await p.waitForURL('**' + href, { timeout: 8000 }).catch(() => {}); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
};
for (const width of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } }); await ctx.addCookies([{ name: 'locale', value: process.env.LOC ?? 'en', url: ADMIN }]); const p = await ctx.newPage();
  await p.goto(`${ADMIN}/login`); await p.fill('#id', '01700000001'); await p.fill('#pw', 'Demo12345'); await p.click('button[type=submit]'); await p.waitForURL('**/center', { timeout: 20000 });
  for (const path of adminPages) { try {
    await go(p, path); await p.waitForTimeout(1500);
    // open the common "add / edit" forms so their fields are checked too
    const tabs = await p.getByRole('tab').all();
    const states = [null, ...tabs.map((_, i) => i)];
    for (const s of states) {
      if (s !== null) { await tabs[s].click().catch(() => {}); await p.waitForTimeout(700); }
      const bad = await p.evaluate(scan);
      const key = `${width}px /center${path}${s !== null ? ` [tab ${s}]` : ''}`;
      if (bad.length) report[key] = [...new Set(bad)];
      if (s === null) await p.screenshot({ path: `${OUT}/${process.env.LOC ?? 'en'}-a${width}${path.replace(/\//g, '_') || '_home'}.png`, fullPage: true });
    }
    // buttons that reveal forms ("Add …", "New …")
    for (const b of await p.getByRole('button', { name: /^(\+ ?)?(Add|New|Create|Invite|Enroll|Import|Write|Announce)/ }).all().then((x) => x.slice(0, 2))) {
      const label = ((await b.textContent({ timeout: 2000 }).catch(() => '')) ?? '').trim().slice(0, 20); await b.click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(500);
      const bad = await p.evaluate(scan); const key = `${width}px /center${path} [after "${label}"]`;
      if (bad.length) report[key] = [...new Set(bad)];
      await p.screenshot({ path: `${OUT}/${process.env.LOC ?? 'en'}-a${width}${path.replace(/\//g, '_') || '_home'}-form.png`, fullPage: true });
      await go(p, path); await p.waitForTimeout(1000);
    }
  } catch (e) { console.log("ERROR on " + path + ": " + String(e).slice(0, 120)); }
  }
  await ctx.close();
}
await browser.close();
for (const [k, v] of Object.entries(report)) { console.log(k); v.slice(0, 8).forEach((x) => console.log('   ' + x)); }
console.log(Object.keys(report).length ? `\n${Object.keys(report).length} screens with problems` : 'no problems found');
