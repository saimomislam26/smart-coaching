#!/usr/bin/env node
// Usage: pnpm logs:clean [days=7]  -> deletes closed 10-minute log files older than N days.
import fs from 'node:fs';
import path from 'node:path';

const days = Number(process.argv[2] ?? 7);
const cutoff = Date.now() - days * 86400_000;
const root = path.resolve(process.env.LOG_DIR ?? 'logs');
let removed = 0;
(function walk(d) {
  if (!fs.existsSync(d)) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); if (!fs.readdirSync(p).length) fs.rmdirSync(p); }
    else if (e.name.endsWith('.log') && fs.statSync(p).mtimeMs < cutoff) { fs.unlinkSync(p); removed++; }
  }
})(root);
console.log(`removed ${removed} log file(s) older than ${days} day(s)`);
