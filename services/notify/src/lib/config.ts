import * as dotenv from 'dotenv';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Load the nearest .env walking up from cwd (monorepo root). Safe to call many times. */
export function loadEnv(): void {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const f = path.join(dir, '.env');
    if (fs.existsSync(f)) {
      dotenv.config({ path: f });
      // resolve relative LOG_DIR against the env file's folder so every service logs to <root>/logs
      if (process.env.LOG_DIR && !path.isAbsolute(process.env.LOG_DIR)) {
        process.env.LOG_DIR = path.resolve(dir, process.env.LOG_DIR);
      }
      return;
    }
    dir = path.dirname(dir);
  }
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name}`);
  return v;
}
