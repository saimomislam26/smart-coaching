import * as path from 'node:path';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Start of the N-minute window containing `date` (UTC). Default window = 10 minutes. */
export function windowStart(date: Date, minutes = 10): Date {
  const d = new Date(date.getTime());
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(Math.floor(d.getUTCMinutes() / minutes) * minutes);
  return d;
}

/** logs/<service>/YYYY/MM/DD/<service>-YYYYMMDD-HHmm.log  (UTC window start) */
export function logFilePath(baseDir: string, service: string, date: Date, minutes = 10): string {
  const w = windowStart(date, minutes);
  const y = pad(w.getUTCFullYear(), 4), mo = pad(w.getUTCMonth() + 1), d = pad(w.getUTCDate());
  const hh = pad(w.getUTCHours()), mm = pad(w.getUTCMinutes());
  return path.join(baseDir, service, y, mo, d, `${service}-${y}${mo}${d}-${hh}${mm}.log`);
}

/** ISO timestamp in Asia/Dhaka (+06:00), for human convenience in log lines. */
export function toDhakaIso(date: Date): string {
  const l = new Date(date.getTime() + 6 * 3600 * 1000);
  return `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}-${pad(l.getUTCDate())}T${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}:${pad(l.getUTCSeconds())}.${pad(l.getUTCMilliseconds(), 3)}+06:00`;
}
