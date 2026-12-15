import { createHash } from 'node:crypto';
import type { FileStorage, UploadTarget } from './s3';

export interface CloudinaryConfig {
  cloudName: string; apiKey: string; apiSecret: string;
  folder?: string;               // everything lives under this folder, e.g. "smart-coaching"
  apiBase?: string;              // default https://api.cloudinary.com — how THIS service reaches Cloudinary (tests point it at a fake)
  browserApiBase?: string;       // how the BROWSER reaches it, if different (default: same as apiBase)
  deliveryBase?: string;         // default https://res.cloudinary.com
}

const ALLOWED_FORMATS = 'jpg,png,webp';
const FORMAT_TYPE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

/** Cloudinary's signature: SHA-1 of the sorted `k=v` pairs joined by `&` (file, cloud_name, resource_type, api_key excluded) + the API secret. */
export function cloudinarySignature(params: Record<string, string | number | undefined>, apiSecret: string): string {
  const toSign = Object.keys(params).filter((k) => params[k] !== undefined && params[k] !== '').sort().map((k) => `${k}=${params[k]}`).join('&');
  return sha1(toSign + apiSecret);
}

/**
 * Cloudinary storage (images). The browser uploads straight to Cloudinary with a server-made SIGNATURE (the API secret never leaves
 * the server); the server then asks Cloudinary what was really stored (size, format) before accepting the file.
 * Our storage key is `<tenant>/<purpose>/<id>.<ext>`; Cloudinary's public_id is `<folder>/<tenant>/<purpose>/<id>` (no extension).
 */
export class CloudinaryStorage implements FileStorage {
  private api: string; private browserApi: string; private delivery: string;
  constructor(private c: CloudinaryConfig, private now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.api = (c.apiBase ?? 'https://api.cloudinary.com').replace(/\/$/, '');
    this.browserApi = (c.browserApiBase ?? this.api).replace(/\/$/, '');
    this.delivery = (c.deliveryBase ?? 'https://res.cloudinary.com').replace(/\/$/, '');
  }

  private publicId(key: string) { return [this.c.folder, key.replace(/\.[A-Za-z0-9]+$/, '')].filter(Boolean).join('/'); }
  private ext(key: string) { return key.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? 'jpg'; }
  private basic() { return 'Basic ' + Buffer.from(`${this.c.apiKey}:${this.c.apiSecret}`).toString('base64'); }
  private endpoint(path: string, base = this.api) { return `${base}/v1_1/${encodeURIComponent(this.c.cloudName)}${path}`; }

  uploadTarget(key: string): UploadTarget {
    const signed = { allowed_formats: ALLOWED_FORMATS, public_id: this.publicId(key), timestamp: this.now() };
    return {
      method: 'POST', url: this.endpoint('/image/upload', this.browserApi), file_field: 'file',
      fields: { ...Object.fromEntries(Object.entries(signed).map(([k, v]) => [k, String(v)])), api_key: this.c.apiKey, signature: cloudinarySignature(signed, this.c.apiSecret) },
    };
  }

  viewUrl(key: string) { return `${this.delivery}/${encodeURIComponent(this.c.cloudName)}/image/upload/${this.publicId(key).split('/').map(encodeURIComponent).join('/')}.${this.ext(key)}`; }

  async head(key: string) {
    const r = await fetch(this.endpoint(`/resources/image/upload/${this.publicId(key).split('/').map(encodeURIComponent).join('/')}`), { headers: { authorization: this.basic() } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`cloudinary lookup failed: ${r.status}`);
    const j = (await r.json()) as { bytes?: number; format?: string };
    return { size: Number(j.bytes ?? 0), contentType: FORMAT_TYPE[String(j.format ?? '').toLowerCase()] ?? `image/${j.format}` };
  }

  async remove(key: string) {
    const signed = { invalidate: 'true', public_id: this.publicId(key), timestamp: this.now() };
    const body = new URLSearchParams({ ...Object.fromEntries(Object.entries(signed).map(([k, v]) => [k, String(v)])), api_key: this.c.apiKey, signature: cloudinarySignature(signed, this.c.apiSecret) });
    const r = await fetch(this.endpoint('/image/destroy'), { method: 'POST', body });
    if (!r.ok) throw new Error(`cloudinary delete failed: ${r.status}`);
  }

  async ensureReady() {
    const r = await fetch(this.endpoint('/ping'), { headers: { authorization: this.basic() } });
    if (!r.ok) throw new Error(`cloudinary credentials not accepted: ${r.status}`);
  }

  static fromEnv(env = process.env): CloudinaryStorage | null {
    if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) return null;
    return new CloudinaryStorage({ cloudName: env.CLOUDINARY_CLOUD_NAME, apiKey: env.CLOUDINARY_API_KEY, apiSecret: env.CLOUDINARY_API_SECRET, folder: env.CLOUDINARY_FOLDER ?? 'smart-coaching', apiBase: env.CLOUDINARY_API_BASE, browserApiBase: env.CLOUDINARY_BROWSER_API_BASE, deliveryBase: env.CLOUDINARY_DELIVERY_BASE });
  }
}
