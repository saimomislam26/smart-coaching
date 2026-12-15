import { createHash, createHmac } from 'node:crypto';

/** Where/how the browser sends the bytes. S3: `PUT url` with headers. Cloudinary: multipart `POST url` with `fields` + the file under `file_field`. */
export interface UploadTarget { method: 'PUT' | 'POST'; url: string; headers?: Record<string, string>; fields?: Record<string, string>; file_field?: string }

/** What the file feature needs from storage. Implementations: Cloudinary (default), S3-compatible (MinIO/R2/S3). Tests use a fake. */
export interface FileStorage {
  /** A short-lived, signed way for the browser to upload `key` straight to storage (bytes never pass through the API). */
  uploadTarget(key: string, contentType: string, expiresSec: number): UploadTarget;
  /** URL the browser uses to show the file. */
  viewUrl(key: string, expiresSec: number): string;
  /** null = object does not exist (yet). */
  head(key: string): Promise<{ size: number; contentType: string | null } | null>;
  remove(key: string): Promise<void>;
  /** Make sure storage is reachable/configured (S3: creates the bucket; Cloudinary: checks the credentials). */
  ensureReady(): Promise<void>;
}
export const FILE_STORAGE = 'FILE_STORAGE';

export interface S3Config {
  endpoint: string;          // how THIS service reaches storage, e.g. http://minio:9000
  publicEndpoint: string;    // how the BROWSER reaches it (used in signed URLs), e.g. http://localhost:9002
  accessKey: string; secretKey: string; bucket: string; region: string;
}

const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const hmac = (k: string | Buffer, s: string) => createHmac('sha256', k).update(s).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p: string) => p.split('/').map(enc).join('/');
const stamp = (d: Date) => d.toISOString().replace(/[:-]|\.\d{3}/g, '');   // 20260101T000000Z

/** Minimal AWS Signature V4 (path-style) — no SDK dependency, keeps the service small and independent. */
export class S3Storage implements FileStorage {
  uploadTarget(key: string, contentType: string, expiresSec: number): UploadTarget { return { method: 'PUT', url: this.presignPut(key, contentType, expiresSec), headers: { 'Content-Type': contentType } }; }
  viewUrl(key: string, expiresSec: number) { return this.presignGet(key, expiresSec); }
  ensureReady() { return this.ensureBucket(); }

  constructor(private c: S3Config, private now: () => Date = () => new Date()) {}

  private signingKey(date: string) {
    return hmac(hmac(hmac(hmac('AWS4' + this.c.secretKey, date), this.c.region), 's3'), 'aws4_request');
  }

  /** Query-string presign (used for browser URLs). */
  /** @internal exposed for the AWS test vector */
  presign(method: 'GET' | 'PUT', base: string, key: string, expiresSec: number, signedHeaders: Record<string, string> = {}): string {
    const u = new URL(base);
    const t = stamp(this.now()); const date = t.slice(0, 8);
    const scope = `${date}/${this.c.region}/s3/aws4_request`;
    const path = this.c.bucket ? `/${this.c.bucket}/${encPath(key)}` : `/${encPath(key)}`;   // empty bucket = virtual-host style (used by the AWS test vector)
    const headers: Record<string, string> = { host: u.host, ...signedHeaders };
    const names = Object.keys(headers).sort();
    const q: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.c.accessKey}/${scope}`,
      'X-Amz-Date': t,
      'X-Amz-Expires': String(expiresSec),
      'X-Amz-SignedHeaders': names.join(';'),
    };
    const canonQuery = Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join('&');
    const canonical = [method, path, canonQuery, names.map((n) => `${n}:${headers[n].trim()}\n`).join(''), names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', t, scope, sha256(canonical)].join('\n');
    const sig = createHmac('sha256', this.signingKey(date)).update(toSign).digest('hex');
    return `${u.origin}${path}?${canonQuery}&X-Amz-Signature=${sig}`;
  }

  presignPut(key: string, contentType: string, expiresSec: number) {
    return this.presign('PUT', this.c.publicEndpoint, key, expiresSec, { 'content-type': contentType });
  }
  presignGet(key: string, expiresSec: number) { return this.presign('GET', this.c.publicEndpoint, key, expiresSec); }

  /** Header-signed server-to-storage request. */
  private async request(method: string, path: string, body: Buffer | '' = ''): Promise<Response> {
    const u = new URL(this.c.endpoint);
    const t = stamp(this.now()); const date = t.slice(0, 8);
    const scope = `${date}/${this.c.region}/s3/aws4_request`;
    const payloadHash = sha256(body);
    const headers: Record<string, string> = { host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': t };
    const names = Object.keys(headers).sort();
    const canonical = [method, path, '', names.map((n) => `${n}:${headers[n]}\n`).join(''), names.join(';'), payloadHash].join('\n');
    const sig = createHmac('sha256', this.signingKey(date)).update(['AWS4-HMAC-SHA256', t, scope, sha256(canonical)].join('\n')).digest('hex');
    const auth = `AWS4-HMAC-SHA256 Credential=${this.c.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
    return fetch(`${u.origin}${path}`, { method, headers: { ...headers, authorization: auth }, body: body === '' ? undefined : body });
  }

  async head(key: string) {
    const r = await this.request('HEAD', `/${this.c.bucket}/${encPath(key)}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`storage HEAD failed: ${r.status}`);
    return { size: Number(r.headers.get('content-length') ?? 0), contentType: r.headers.get('content-type') };
  }

  async remove(key: string) {
    const r = await this.request('DELETE', `/${this.c.bucket}/${encPath(key)}`);
    if (!r.ok && r.status !== 404) throw new Error(`storage DELETE failed: ${r.status}`);
  }

  async ensureBucket() {
    const path = `/${this.c.bucket}`;
    const r = await this.request('PUT', path);
    if (!r.ok && r.status !== 409) throw new Error(`storage bucket create failed: ${r.status} ${await r.text()}`);
  }

  static fromEnv(): S3Storage {
    const e = process.env;
    const endpoint = e.S3_ENDPOINT ?? 'http://localhost:9002';
    return new S3Storage({
      endpoint, publicEndpoint: e.S3_PUBLIC_ENDPOINT ?? endpoint,
      accessKey: e.S3_ACCESS_KEY ?? 'minioadmin', secretKey: e.S3_SECRET_KEY ?? 'minioadmin',
      bucket: e.S3_BUCKET ?? 'sc-files', region: e.S3_REGION ?? 'us-east-1',
    });
  }
}
