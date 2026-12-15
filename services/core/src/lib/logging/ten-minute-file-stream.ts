import * as fs from 'node:fs';
import * as path from 'node:path';
import { logFilePath } from './window';

/**
 * pino destination: appends each log line to the file of the current N-minute window
 * (default 10). When the window changes the previous file is closed and never touched again.
 * Empty windows create no file. A restart inside a window appends to that window's file.
 * Logging must never crash the service: on failure we fall back to stderr once.
 */
export class TenMinuteFileStream {
  private current?: { file: string; stream: fs.WriteStream };
  private failed = false;

  constructor(
    private readonly baseDir: string,
    private readonly service: string,
    private readonly windowMinutes = 10,
    private readonly now: () => Date = () => new Date(),
  ) {}

  write(line: string): void {
    try {
      const file = logFilePath(this.baseDir, this.service, this.now(), this.windowMinutes);
      if (!this.current || this.current.file !== file) {
        this.rotate(file);
      }
      this.current!.stream.write(line);
    } catch (err) {
      if (!this.failed) {
        this.failed = true;
        process.stderr.write(`{"level":"warn","event":"log.sink.failed","msg":${JSON.stringify(String(err))}}\n`);
      }
    }
  }

  private rotate(file: string): void {
    this.current?.stream.end();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stream = fs.createWriteStream(file, { flags: 'a', mode: 0o640 });
    stream.on('error', () => {
      this.failed = true;
    });
    this.current = { file, stream };
  }

  /** Flush and close the open file (call on shutdown). */
  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.current) return resolve();
      const s = this.current.stream;
      this.current = undefined;
      s.end(() => resolve());
    });
  }

  currentFile(): string | undefined {
    return this.current?.file;
  }
}
