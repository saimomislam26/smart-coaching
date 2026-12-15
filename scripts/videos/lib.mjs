// Feature-video helper: records the real screens of the running Docker stack (Playwright video) and burns a subtitle bar,
// a moving cursor dot and title cards into the page, so every step is explained on screen. Output: docs/user-guide/videos/*.webm
import { chromium } from 'playwright-core';
import { mkdirSync, renameSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ADMIN = 'http://localhost:3100'; export const WEB = 'http://localhost:3200'; export const API = 'http://localhost:4100/api/v1';
export const PW = 'Demo12345'; export const SLUG = 'smart-demo';
const OUT = process.env.VIDEO_OUT ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'user-guide', 'videos');
mkdirSync(OUT, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OVERLAY = () => {
  const KEY = '__sc_sub';
  const css = `#__sub{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);max-width:82%;z-index:2147483647;background:rgba(15,23,42,.92);color:#fff;font:600 21px/1.35 Inter,system-ui,sans-serif;padding:12px 22px;border-radius:14px;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none;transition:opacity .25s}
  #__dot{position:fixed;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(244,63,94,.55);border:2px solid #f43f5e;z-index:2147483646;pointer-events:none;transition:transform .12s}
  #__card{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:linear-gradient(135deg,#4f46e5,#7c3aed);color:#fff;text-align:center;font-family:Inter,system-ui,sans-serif;padding:40px}
  #__card h1{font-size:46px;margin:0 0 14px}#__card p{font-size:24px;margin:0;opacity:.92}
  #__hl{position:fixed;z-index:2147483645;pointer-events:none;border:3px solid #f59e0b;border-radius:10px;box-shadow:0 0 0 6px rgba(245,158,11,.25);transition:all .2s}`;
  const mount = () => {
    if (document.getElementById('__sub') || !document.documentElement) return;
    const st = document.createElement('style'); st.textContent = css; document.documentElement.appendChild(st);
    const s = document.createElement('div'); s.id = '__sub'; document.documentElement.appendChild(s);
    const d = document.createElement('div'); d.id = '__dot'; d.style.left = '-50px'; d.style.top = '-50px'; document.documentElement.appendChild(d);
    const t = sessionStorage.getItem(KEY) || ''; s.textContent = t; s.style.opacity = t ? 1 : 0;
    const p = JSON.parse(sessionStorage.getItem('__sc_pos') || 'null'); if (p) { d.style.left = p[0] + 'px'; d.style.top = p[1] + 'px'; }
  };
  mount(); document.addEventListener('DOMContentLoaded', mount); new MutationObserver(mount).observe(document, { childList: true });
  addEventListener('mousemove', (e) => { const d = document.getElementById('__dot'); if (d) { d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; } sessionStorage.setItem('__sc_pos', JSON.stringify([e.clientX, e.clientY])); }, true);
  addEventListener('mousedown', () => { const d = document.getElementById('__dot'); if (d) d.style.transform = 'scale(1.7)'; }, true);
  addEventListener('mouseup', () => { const d = document.getElementById('__dot'); if (d) d.style.transform = 'scale(1)'; }, true);
};

export async function launch() {
  return chromium.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--force-device-scale-factor=1'] });
}

/** One video = one scene. `fn(v)` gets the helpers below. The finished file is docs/user-guide/videos/<name>.webm */
export async function scene(browser, name, fn, { locale = 'en' } = {}) {
  const dir = join(OUT, '.tmp-' + name); mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir, size: { width: 1280, height: 720 } }, locale: locale === 'bn' ? 'bn-BD' : 'en-GB', timezoneId: 'Asia/Dhaka' });
  await ctx.addInitScript(OVERLAY);
  const page = await ctx.newPage(); const video = page.video();
  let x = 640, y = 360;
  const v = {
    page,
    sleep,
    /** show a subtitle for roughly the time it takes to read it */
    async say(text, ms) {
      if (process.env.VDEBUG) console.log("   say", page.url().replace(/^https?:..localhost:/, ""), "|", text.slice(0, 40));
      await page.evaluate((t) => { sessionStorage.setItem('__sc_sub', t); const s = document.getElementById('__sub'); if (s) { s.textContent = t; s.style.opacity = t ? 1 : 0; } }, text).catch(() => {});
      await sleep(ms ?? Math.max(1800, 700 + text.length * 55));
    },
    async hush() { await page.evaluate(() => { sessionStorage.setItem('__sc_sub', ''); const s = document.getElementById('__sub'); if (s) s.style.opacity = 0; }).catch(() => {}); },
    async card(title, sub = '', ms = 3200) {
      await page.evaluate(([t, s]) => { document.getElementById('__card')?.remove(); const c = document.createElement('div'); c.id = '__card'; c.innerHTML = `<div><h1></h1><p></p></div>`; c.querySelector('h1').textContent = t; c.querySelector('p').textContent = s; document.documentElement.appendChild(c); }, [title, sub]);
      await sleep(ms);
      await page.evaluate(() => document.getElementById('__card')?.remove());
    },
    async go(url) { await page.goto(url); await page.waitForLoadState('networkidle').catch(() => {}); await sleep(600); },
    /** glide the cursor to an element, outline it, then click */
    async point(loc, { click = false, hold = 500 } = {}) {
      const el = typeof loc === 'string' ? page.locator(loc).first() : loc.first();
      await el.waitFor({ state: 'visible', timeout: 15000 }); await el.evaluate((n) => n.scrollIntoView({ block: 'center', behavior: 'instant' })).catch(() => {}); await sleep(350);
      const b = await el.boundingBox(); if (!b) return;
      const tx = b.x + Math.min(b.width / 2, 120), ty = b.y + b.height / 2;
      await page.mouse.move(tx, ty, { steps: 22 }); x = tx; y = ty; await sleep(hold);
      if (click) { await page.mouse.down(); await sleep(90); await page.mouse.up(); await sleep(450); }
    },
    async click(loc, opts) { await v.point(loc, { click: true, ...opts }); },
    async type(loc, text, { delay = 55 } = {}) {
      const el = typeof loc === 'string' ? page.locator(loc).first() : loc.first();
      await v.point(el, { click: true, hold: 250 });
      const kind = await el.getAttribute('type').catch(() => null);
      if (kind === 'date' || kind === 'time' || kind === 'month' || kind === 'datetime-local') await el.fill(text); else { await el.fill(''); await el.pressSequentially(text, { delay }); }
      await sleep(350);
    },
    async pick(loc, label) { const el = typeof loc === 'string' ? page.locator(loc).first() : loc.first(); await v.point(el, { hold: 300 }); await el.selectOption(label); await sleep(500); },
    async menu(label) { await v.click(page.locator(`nav a:has-text("${label}")`).first()); await page.waitForLoadState('networkidle').catch(() => {}); await sleep(900); },
    async tabs(label) { await v.click(page.getByRole('tab', { name: label }).first().or(page.getByRole('button', { name: label }).first())); await sleep(700); },
    has: (t, ms = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false),
  };
  let err = null;
  try { await fn(v); await sleep(1200); } catch (e) { err = e; console.log(`  ✗ ${name}: ${String(e).slice(0, 300)} @ ${page.url()}`); await page.screenshot({ path: join(OUT, `.fail-${name}.png`) }).catch(() => {}); }
  await ctx.close();
  const tmp = await video.path(); const dest = join(OUT, name + '.webm');
  if (existsSync(tmp)) renameSync(tmp, dest);
  console.log(`${err ? '⚠' : '✓'} ${name}.webm`);
  return !err;
}

/** the sign-in forms: admin panel needs the center code, the website portal does not */
export async function adminLogin(v, id, { slug = SLUG, pw = PW } = {}) {
  await v.go(`${ADMIN}/login`);
  await v.type('#id', id); await v.type('#pw', pw);
  await v.click('button[type=submit]');
  if (await v.page.locator('#center').waitFor({ timeout: 4000 }).then(() => true).catch(() => false)) { await v.type('#center', slug); await v.click('button[type=submit]'); }
  await v.page.waitForURL('**/{center,platform}**', { timeout: 20000 }); await v.page.waitForLoadState('networkidle').catch(() => {}); await sleep(900);
}
export async function portalLogin(v, id, { pw = PW } = {}) {
  await v.go(`${WEB}/login`); await v.type('#id', id); await v.type('#pw', pw);
  await v.click('button[type=submit]'); await v.page.waitForURL(/\/(student|teacher|guardian|centers)/, { timeout: 20000 }); await v.page.waitForLoadState('networkidle').catch(() => {}); await sleep(1200);
}
export const api = async (p, { method = 'GET', body, token } = {}) => { const r = await fetch(API + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, b: await r.json().catch(() => null) }; };
/** an optional step: if the screen differs a little, the video carries on instead of stopping */
export const soft = async (f) => { try { await f(); } catch (e) { console.log('   · step skipped: ' + String(e).split('\n')[0].slice(0, 110)); } };
