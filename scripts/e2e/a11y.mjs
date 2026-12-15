// Accessibility checks (M8): scans key screens for the basics Lighthouse looks at: page language and title, one main landmark, one h1,
// names on buttons / links / fields / images, duplicate ids, tap targets on a phone, and sideways scrolling.
// Needs the Docker stack and demo data. Set CHROME to the browser's path. Prints findings; exits 1 when there are any.
import { chromium } from 'playwright-core';
const ADMIN = 'http://localhost:3100'; const WEB = 'http://localhost:3200';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const found = [];
const scan = (name) => (p) => p.evaluate(() => {
  const out = []; const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (e) => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.getAttribute('title') || e.textContent || '').trim();
  if (!document.documentElement.lang) out.push('html has no lang');
  if (!document.title.trim()) out.push('page has no title');
  if (document.querySelectorAll('main, [role=main]').length !== 1) out.push(`main landmarks: ${document.querySelectorAll('main, [role=main]').length}`);
  const h1 = [...document.querySelectorAll('h1')].filter(vis).length; if (h1 !== 1) out.push(`visible h1 count: ${h1}`);
  for (const b of document.querySelectorAll('button, [role=button], a[href]')) if (vis(b) && !label(b) && !b.querySelector('img[alt]:not([alt=""])')) out.push(`no name: <${b.tagName.toLowerCase()}> ${b.outerHTML.slice(0, 90)}`);
  for (const i of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    if (!vis(i)) continue;
    const named = i.getAttribute('aria-label') || i.getAttribute('aria-labelledby') || (i.id && document.querySelector(`label[for="${CSS.escape(i.id)}"]`)) || i.closest('label') || i.getAttribute('title');
    if (!named) out.push(`field without label: ${i.outerHTML.slice(0, 90)}`);
  }
  for (const im of document.querySelectorAll('img')) if (vis(im) && !im.hasAttribute('alt')) out.push(`img without alt: ${im.src.slice(0, 60)}`);
  const ids = {}; for (const e of document.querySelectorAll('[id]')) ids[e.id] = (ids[e.id] ?? 0) + 1;
  for (const [k, v] of Object.entries(ids)) if (v > 1) out.push(`duplicate id: ${k}`);
  if (innerWidth < 500) {
    const small = [...document.querySelectorAll('button, a[href], input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select')].filter((e) => vis(e) && !e.closest('[aria-hidden=true]')).filter((e) => { const r = e.getBoundingClientRect(); return r.height < 32 || r.width < 32; });
    for (const e of small.slice(0, 6)) out.push(`small tap target (${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}): ${(label(e) || e.outerHTML).slice(0, 60)}`);
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('sideways scroll');
  }
  return out;
}).then((r) => r.forEach((x) => found.push(`${name}: ${x}`)));
try {
  for (const [label, w] of [['desktop', 1280], ['phone', 390]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 } }); const pg = await ctx.newPage();
    await pg.goto(`${ADMIN}/login`); await scan(`admin login ${label}`)(pg);
    await pg.fill('#id', '01700000001'); await pg.fill('#pw', 'Demo12345'); await pg.click('button[type=submit]'); await pg.waitForURL('**/center', { timeout: 20000 });
    // the session token lives in memory, so move between pages by clicking the menu (a full reload would show the sign-in page)
    await pg.waitForLoadState('networkidle'); await scan(`admin /center ${label}`)(pg);
    if (w < 500) { const burger = pg.locator('button[aria-label*="enu"], button[aria-controls]').first(); if (await burger.count()) await burger.click().catch(() => {}); }
    for (const path of ['/center/students', '/center/billing', '/center/attendance', '/center/schedule']) {
      const link = pg.locator(`a[href="${path}"]`).first(); if (!(await link.count())) { found.push(`admin ${path} ${label}: no menu link`); continue; }
      await link.evaluate((e) => e.click()); await pg.waitForURL(`**${path}`, { timeout: 15000 }); await pg.waitForLoadState('networkidle'); await scan(`admin ${path} ${label}`)(pg);
    }
    const web = await ctx.newPage(); await web.goto(`${WEB}/`); await scan(`web home ${label}`)(web);
    await web.goto(`${WEB}/login`); await scan(`web login ${label}`)(web);
    await web.goto(`${WEB}/register`); await scan(`web register ${label}`)(web);
    await ctx.close();
  }
} finally { await browser.close(); }
const uniq = [...new Set(found)];
console.log(uniq.join('\n') || 'no findings'); console.log(`\n${uniq.length} finding(s)`); process.exit(uniq.length ? 1 : 0);
