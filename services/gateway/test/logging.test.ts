import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { windowStart, logFilePath, toDhakaIso, TenMinuteFileStream, redactDeep, createLogger, runWithContext } from '../src/lib';

describe('10-minute windows', () => {
  it('floors to the 10-minute boundary (UTC)', () => {
    expect(windowStart(new Date('2026-11-04T14:29:59.999Z')).toISOString()).toBe('2026-11-04T14:20:00.000Z');
    expect(windowStart(new Date('2026-11-04T14:30:00.000Z')).toISOString()).toBe('2026-11-04T14:30:00.000Z');
    expect(windowStart(new Date('2026-11-04T23:59:59Z')).toISOString()).toBe('2026-11-04T23:50:00.000Z');
  });
  it('builds the documented path, across day/month/year boundaries', () => {
    expect(logFilePath('logs', 'billing', new Date('2026-11-04T14:23:07Z'))).toBe('logs/billing/2026/11/04/billing-20261104-1420.log');
    expect(logFilePath('logs', 'core', new Date('2026-12-31T23:55:00Z'))).toBe('logs/core/2026/12/31/core-20261231-2350.log');
    expect(logFilePath('logs', 'core', new Date('2027-01-01T00:00:00Z'))).toBe('logs/core/2027/01/01/core-20270101-0000.log');
  });
  it('renders Dhaka local time', () => {
    expect(toDhakaIso(new Date('2026-11-04T14:23:07.412Z'))).toBe('2026-11-04T20:23:07.412+06:00');
  });
});

describe('TenMinuteFileStream', () => {
  it('starts a new file when the window changes and never rewrites the old one', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-log-'));
    let now = new Date('2026-11-04T14:21:00Z');
    const s = new TenMinuteFileStream(dir, 'svc', 10, () => now);
    s.write('a\n'); s.write('b\n');
    now = new Date('2026-11-04T14:29:59Z'); s.write('c\n');
    now = new Date('2026-11-04T14:30:00Z'); s.write('d\n');
    await s.close();
    const f1 = path.join(dir, 'svc/2026/11/04/svc-20261104-1420.log');
    const f2 = path.join(dir, 'svc/2026/11/04/svc-20261104-1430.log');
    expect(fs.readFileSync(f1, 'utf8')).toBe('a\nb\nc\n');
    expect(fs.readFileSync(f2, 'utf8')).toBe('d\n');
  });
  it('appends after a restart inside the same window and creates no file for empty windows', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-log-'));
    const now = new Date('2026-11-04T10:05:00Z');
    const a = new TenMinuteFileStream(dir, 'svc', 10, () => now); a.write('1\n'); await a.close();
    const b = new TenMinuteFileStream(dir, 'svc', 10, () => now); b.write('2\n'); await b.close();
    expect(fs.readFileSync(path.join(dir, 'svc/2026/11/04/svc-20261104-1000.log'), 'utf8')).toBe('1\n2\n');
    expect(fs.readdirSync(path.join(dir, 'svc/2026/11/04'))).toHaveLength(1);
  });
  it('never throws when the directory is unwritable', () => {
    const blocker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-log-')), 'iamafile');
    fs.writeFileSync(blocker, 'x'); // a file where a directory is needed -> ENOTDIR
    const s = new TenMinuteFileStream(blocker, 'svc');
    expect(() => s.write('x\n')).not.toThrow();
  });
});

describe('redaction', () => {
  it('redacts secrets and masks phones, deeply', () => {
    const out: any = redactDeep({ user: 'x', password: 'p', nested: { token: 't', phone: '+8801712345678', arr: [{ otp: '123456' }] }, card_number: '4111' });
    expect(out.password).toBe('[REDACTED]');
    expect(out.nested.token).toBe('[REDACTED]');
    expect(out.nested.arr[0].otp).toBe('[REDACTED]');
    expect(out.card_number).toBe('[REDACTED]');
    expect(out.nested.phone).toBe('+88017****5678');
  });
});

describe('createLogger', () => {
  it('writes JSON lines with ts, service and request_id from context; redacts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-log-'));
    const logger = createLogger({ service: 'testsvc', dir, stdout: false, level: 'debug' });
    runWithContext({ requestId: 'req-1', tenantId: 't-1' }, () => logger.info({ event: 'x.y', password: 'secret' }, 'hello'));
    await logger.closeSinks();
    const file = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).find((e) => e.isFile())!;
    const line = JSON.parse(fs.readFileSync(path.join(file.parentPath, file.name), 'utf8').trim());
    expect(line).toMatchObject({ level: 'info', service: 'testsvc', event: 'x.y', msg: 'hello', request_id: 'req-1', tenant_id: 't-1', password: '[REDACTED]' });
    expect(line.ts).toMatch(/Z$/);
    expect(line.ts_local).toMatch(/\+06:00$/);
  });
});

describe('log levels', () => {
  it('debug lines reach the file when level=debug and are dropped when level=info', async () => {
    for (const [level, expected] of [['debug', 1], ['info', 0]] as const) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-log-'));
      const logger = createLogger({ service: 'lv', dir, stdout: false, level });
      logger.debug({ event: 'd' }, 'dbg'); logger.info({ event: 'i' }, 'inf');
      await logger.closeSinks();
      const f = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).find((e) => e.isFile())!;
      const lines = fs.readFileSync(path.join(f.parentPath, f.name), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(lines.filter((l) => l.event === 'd')).toHaveLength(expected);
      expect(lines.filter((l) => l.event === 'i')).toHaveLength(1);
    }
  });
});
