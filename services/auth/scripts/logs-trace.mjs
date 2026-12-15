#!/usr/bin/env node
// Usage: pnpm logs:trace <request_id>  -> time-ordered timeline of that request across ALL services.
import fs from 'node:fs';
import path from 'node:path';

const id = process.argv[2];
if (!id) { console.error('usage: logs:trace <request_id>'); process.exit(1); }
const root = path.resolve(process.env.LOG_DIR ?? 'logs');
const hits = [];
(function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.log')) {
      for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
        if (!line.includes(id)) continue;
        try { const j = JSON.parse(line); if (j.request_id === id) hits.push(j); } catch {}
      }
    }
  }
})(root);
hits.sort((a, b) => a.ts.localeCompare(b.ts));
for (const h of hits) console.log(`${h.ts_local}  ${h.service.padEnd(9)} ${h.level.padEnd(5)} ${h.event ?? ''}  ${h.msg ?? ''}`);
if (!hits.length) console.log('no entries found');
