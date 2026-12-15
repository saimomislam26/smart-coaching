#!/usr/bin/env node
// Usage: pnpm logs:tail <service>   -> follows the newest 10-minute log file of that service.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const service = process.argv[2];
if (!service) { console.error('usage: logs:tail <service>'); process.exit(1); }
const root = path.resolve(process.env.LOG_DIR ?? path.join('services', service, 'logs'), process.env.LOG_DIR ? service : service);

function newest(dir) {
  if (!fs.existsSync(dir)) return null;
  let best = null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const c = e.isDirectory() ? newest(p) : p;
    if (c && (!best || c > best)) best = c; // names sort chronologically
  }
  return best;
}
let current = null, child = null;
const pick = () => {
  const f = newest(root);
  if (f && f !== current) { child?.kill(); current = f; console.error(`== ${f}`); child = spawn('tail', ['-n', '20', '-F', f], { stdio: 'inherit' }); }
};
pick(); setInterval(pick, 5000);
