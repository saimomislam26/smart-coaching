// Records every chapter video in order (01 and 02 create and use a brand-new center; the rest use the Smart Demo Academy data).
// Usage: node run-all.mjs [01 03 ...]   (numbers pick chapters; none = all)
import { readdirSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.VIDEO_OUT ?? join(here, '..', '..', 'docs', 'user-guide', 'videos'); mkdirSync(out, { recursive: true });
const want = process.argv.slice(2);
const files = readdirSync(here).filter((f) => /^\d\d-.*\.mjs$/.test(f)).filter((f) => !want.length || want.includes(f.slice(0, 2))).sort();
for (const f of files) {
  console.log(`\n▶ ${f}`);
  const r = spawnSync(process.execPath, [join(here, f)], { stdio: 'inherit', env: { ...process.env, VIDEO_OUT: out } });
  if (r.status !== 0) console.log(`  (exit ${r.status})`);
  await new Promise((res) => setTimeout(res, 20000));   // the sign-in limit is 10 per minute
}
