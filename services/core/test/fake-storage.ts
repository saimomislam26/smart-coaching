import type { FileStorage } from '../src/files/s3';

/** In-memory object store for tests: "uploading" = calling put(). */
export class FakeStorage implements FileStorage {
  down = false;                                   // simulate storage being unreachable
  bucketCalls = 0;
  objects = new Map<string, { size: number; contentType: string }>();
  put(key: string, size: number, contentType: string) { this.objects.set(key, { size, contentType }); }
  uploadTarget(key: string, contentType: string, exp: number) { return { method: 'PUT' as const, url: `http://storage.test/put/${key}?ct=${encodeURIComponent(contentType)}&exp=${exp}`, headers: { 'Content-Type': contentType } }; }
  viewUrl(key: string, exp: number) { return `http://storage.test/get/${key}?exp=${exp}`; }
  async head(key: string) { if (this.down) throw new Error('connect ECONNREFUSED'); const o = this.objects.get(key); return o ? { size: o.size, contentType: o.contentType } : null; }
  async remove(key: string) { this.objects.delete(key); }
  async ensureReady() { this.bucketCalls++; if (this.down) throw new Error('connect ECONNREFUSED'); }
}
