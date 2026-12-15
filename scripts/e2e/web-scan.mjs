// Needs the Docker stack with the demo data (demo owner 01700000001, nila@example.test, guardian@example.test) and playwright-core. Set CHROME to the browser path; LOC=bn, WIDTHS=320,390 and OUT are optional.
// Public website and portals: overlapping / overflowing controls at phone and tablet widths, English and Bangla.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
const OUT = '../shots'; mkdirSync(OUT, { recursive: true });
const WEB = 'http://localhost:3200';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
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
for (const loc of ['en', 'bn']) for (const width of [320, 390, 768]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } }); await ctx.addCookies([{ name: 'locale', value: loc, url: WEB }]);
  const p = await ctx.newPage();
  const check = async (name) => {
    await p.waitForTimeout(1200); const bad = await p.evaluate(scan);
    if (bad.length) report[`${loc} ${width}px ${name}`] = [...new Set(bad)];
    await p.screenshot({ path: `${OUT}/w-${loc}-${width}-${name.replace(/\W+/g, '_')}.png`, fullPage: true });
  };
  for (const path of ['/', '/centers', '/login', '/register', '/forgot', '/invite']) { await p.goto(WEB + path); await check(path); }
  await p.goto(WEB + '/register');
  for (let i = 0; i < 4; i++) {
    const next = p.getByRole('button', { name: /next|পরবর্তী|continue|এগিয়ে/i }).first();
    if (!(await next.count())) break;
    await next.click().catch(() => {}); await check('register-step' + (i + 1));
  }
  for (const [who, id] of [['guardian', 'guardian@example.test'], ['student', 'nila@example.test']]) {
    await p.goto(WEB + '/login'); await p.fill('#id', id); await p.fill('#pw', 'Demo12345'); await p.click('button[type=submit]');
    await p.waitForURL('**/' + who, { timeout: 20000 }).catch(() => {});
    await check('portal-' + who);
    await ctx.clearCookies(); await ctx.addCookies([{ name: 'locale', value: loc, url: WEB }]);
  }
  await ctx.close();
}
await browser.close();
for (const [k, v] of Object.entries(report)) { console.log(k); v.slice(0, 6).forEach((x) => console.log('   ' + x)); }
console.log(Object.keys(report).length ? `\n${Object.keys(report).length} screens with problems` : 'no problems found');
