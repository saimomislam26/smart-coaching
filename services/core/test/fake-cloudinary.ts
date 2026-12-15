import http from 'node:http';
import { createHash } from 'node:crypto';

/** A small stand-in for Cloudinary's upload / lookup / delete / ping endpoints, verifying signatures the way Cloudinary does. */
export class FakeCloudinary {
  server!: http.Server; base = '';
  resources = new Map<string, { bytes: number; format: string; data?: Buffer }>();
  log: string[] = [];
  constructor(private cloud: string, private key: string, private secret: string) {}

  private sign(params: Record<string, string>) {
    const toSign = Object.keys(params).filter((k) => !['file', 'api_key', 'signature', 'cloud_name', 'resource_type'].includes(k) && params[k] !== '').sort().map((k) => `${k}=${params[k]}`).join('&');
    return createHash('sha1').update(toSign + this.secret).digest('hex');
  }
  private basicOk(req: http.IncomingMessage) { return req.headers.authorization === 'Basic ' + Buffer.from(`${this.key}:${this.secret}`).toString('base64'); }

  async start() {
    this.server = http.createServer(async (req, res) => {
      const url = new URL(req.url!, 'http://x'); const json = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' }); return res.end(); }
      res.setHeader('access-control-allow-origin', '*');
      // delivery: /res/<cloud>/image/upload/<public_id>.<ext>  (only so a browser can actually show the image in end-to-end runs)
      if (url.pathname.startsWith(`/res/${this.cloud}/image/upload/`)) {
        const id = decodeURIComponent(url.pathname.slice(`/res/${this.cloud}/image/upload/`.length)).replace(/\.[A-Za-z0-9]+$/, '');
        const r = this.resources.get(id);
        if (!r?.data) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': r.format === 'png' ? 'image/png' : r.format === 'webp' ? 'image/webp' : 'image/jpeg' }); return res.end(r.data);
      }
      if (url.pathname === '/__log') return json(200, { log: this.log, keys: [...this.resources.keys()] });
      const prefix = `/v1_1/${this.cloud}`;
      if (!url.pathname.startsWith(prefix)) return json(404, { error: { message: 'bad cloud' } });
      const route = url.pathname.slice(prefix.length);
      this.log.push(`${req.method} ${route}`);
      if (route === '/ping') return this.basicOk(req) ? json(200, { status: 'OK' }) : json(401, { error: { message: 'Invalid credentials' } });
      if (req.method === 'GET' && route.startsWith('/resources/image/upload/')) {
        if (!this.basicOk(req)) return json(401, { error: { message: 'Invalid credentials' } });
        const r = this.resources.get(decodeURIComponent(route.slice('/resources/image/upload/'.length)));
        return r ? json(200, { bytes: r.bytes, format: r.format }) : json(404, { error: { message: 'Resource not found' } });
      }
      const form = await new Response(req as any, { headers: req.headers as any, method: 'POST', duplex: 'half' } as any).formData().catch(() => null);
      if (!form) return json(400, { error: { message: 'bad form' } });
      const f: Record<string, string> = {}; let file: File | null = null;
      for (const [k, v] of form.entries()) { if (typeof v === 'string') f[k] = v; else file = v; }
      if (f.api_key !== this.key || this.sign(f) !== f.signature) return json(401, { error: { message: 'Invalid Signature' } });
      if (route === '/image/upload') {
        if (!file) return json(400, { error: { message: 'Missing file' } });
        const fmt = file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'bin';
        if (f.allowed_formats && !f.allowed_formats.split(',').includes(fmt)) return json(400, { error: { message: 'Image format not allowed' } });
        this.resources.set(f.public_id, { bytes: file.size, format: fmt, data: Buffer.from(await file.arrayBuffer()) });
        return json(200, { public_id: f.public_id, bytes: file.size, format: fmt });
      }
      if (route === '/image/destroy') { const had = this.resources.delete(f.public_id); return json(200, { result: had ? 'ok' : 'not found' }); }
      return json(404, { error: { message: 'unknown' } });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${(this.server.address() as any).port}`;
  }
  stop() { return new Promise<void>((r) => this.server.close(() => r())); }
}
