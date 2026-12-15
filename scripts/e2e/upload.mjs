import { chromium } from 'playwright-core';
// the app asks in its own box (components/ui/dialog.tsx): answer it like a person would, whenever it appears
const autoConfirm = (p) => p.addInitScript(() => {
  new MutationObserver(() => {
    const d = document.querySelector('dialog[open]:not([data-auto])');
    if (!d) return;
    d.setAttribute('data-auto', '1');
    setTimeout(() => d.querySelector('[data-dialog="confirm"]')?.click(), 50);
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
});
// Logo/banner upload through the real UI. Needs fake-cloudinary.mjs on :9099 wired into Core (CLOUDINARY_* env, see README.md) — or real Cloudinary keys (then drop the storage-log lines).
const results = []; const check = (n, ok, x = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : '  ← ' + x}`); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage(); await autoConfirm(page);
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
const has = (t, ms = 8000) => page.getByText(t, { exact: false }).first().waitFor({ timeout: ms }).then(() => true).catch(() => false);
const loaded = async (alt) => page.waitForFunction((a) => { const i = document.querySelector(`img[alt="${a}"]`); return i && i.complete && i.naturalWidth > 0; }, alt, { timeout: 8000 }).then(() => true).catch(() => false);
try {
  await page.goto('http://localhost:3100/login');
  await page.fill('#id', '01700000001'); await page.fill('#pw', 'Demo12345'); await page.click('button[type=submit]');
  await page.waitForURL('**/center'); await page.click('nav a:has-text("Profile")'); await page.waitForSelector('#name');
  await page.setInputFiles('input[type=file] >> nth=0', { name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  check('uploading a logo through the UI succeeds', await has('Image updated.'));
  check('the new logo renders (browser fetched it via the signed GET link)', await loaded('Logo'));
  await page.setInputFiles('input[type=file] >> nth=1', { name: 'banner.png', mimeType: 'image/png', buffer: PNG });
  check('uploading a banner through the UI succeeds', await page.getByText('Image updated.').nth(1).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  check('the banner renders', await loaded('Banner'));
  await page.reload(); await page.waitForSelector('#name');
  check('after a reload both images are still there', (await loaded('Logo')) && (await loaded('Banner')));
  await page.locator('button:has-text("Remove")').first().click();
  check('removing the logo works', await has('Image removed.'));
  await page.reload(); await page.waitForSelector('#name');
  check('after reload the logo is gone but the banner stays', (await page.locator('img[alt="Logo"]').count()) === 0 && (await loaded('Banner')));
  await page.locator('button:has-text("Remove")').first().click(); await has('Image removed.');
} catch (e) { check('script ran to the end', false, String(e).slice(0, 300)); await page.screenshot({ path: 'shot-upload-fail.png', fullPage: true }).catch(() => {}); }
await browser.close();
const log = await (await fetch('http://localhost:9099/__log')).json();
console.log('\nCloudinary saw:\n  ' + log.log.slice(-12).join('\n  ')); console.log('objects left in storage:', log.keys.length);
console.log('browser errors:', errors.length ? errors : 'none'); console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
