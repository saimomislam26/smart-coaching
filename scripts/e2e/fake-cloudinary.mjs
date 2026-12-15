// Stand-in for Cloudinary (signed upload, admin lookup, destroy, ping, delivery) — verifies signatures like Cloudinary does.
// Usage: node fake-cloudinary.mjs   (port 9099; CLOUD/KEY/SECRET via env, defaults democloud / KEY123 / SECRET456). See README.md.
import http from 'node:http';
import { createHash } from 'node:crypto';
const CLOUD = process.env.CLOUD ?? 'democloud', KEY = process.env.KEY ?? 'KEY123', SECRET = process.env.SECRET ?? 'SECRET456', PORT = Number(process.env.PORT ?? 9099);
const store = new Map(); const log = [];
const sign = (p) => createHash('sha1').update(Object.keys(p).filter((k) => !['file', 'api_key', 'signature', 'cloud_name', 'resource_type'].includes(k) && p[k] !== '').sort().map((k) => `${k}=${p[k]}`).join('&') + SECRET).digest('hex');
const basic = (req) => req.headers.authorization === 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64');
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const json = (c, b) => { res.writeHead(c, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(b)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': '*' }); return res.end(); }
  if (url.pathname === '/__log') return json(200, { log, keys: [...store.keys()] });
  if (url.pathname.startsWith(`/res/${CLOUD}/image/upload/`)) {
    const r = store.get(decodeURIComponent(url.pathname.slice(`/res/${CLOUD}/image/upload/`.length)).replace(/\.[A-Za-z0-9]+$/, ''));
    log.push(`GET delivery ${r ? 200 : 404}`);
    if (!r) { res.writeHead(404, { 'access-control-allow-origin': '*' }); return res.end(); }
    res.writeHead(200, { 'content-type': `image/${r.format === 'jpg' ? 'jpeg' : r.format}`, 'access-control-allow-origin': '*' }); return res.end(r.data);
  }
  const route = url.pathname.replace(`/v1_1/${CLOUD}`, ''); log.push(`${req.method} ${route}`);
  if (route === '/ping') return basic(req) ? json(200, { status: 'OK' }) : json(401, { error: { message: 'Invalid credentials' } });
  if (req.method === 'GET' && route.startsWith('/resources/image/upload/')) {
    if (!basic(req)) return json(401, {});
    const r = store.get(decodeURIComponent(route.slice('/resources/image/upload/'.length))); return r ? json(200, { bytes: r.data.length, format: r.format }) : json(404, { error: { message: 'Resource not found' } });
  }
  const form = await new Response(req, { headers: req.headers, method: 'POST', duplex: 'half' }).formData().catch(() => null);
  if (!form) return json(400, { error: { message: 'bad form' } });
  const f = {}; let file = null; for (const [k, v] of form.entries()) { if (typeof v === 'string') f[k] = v; else file = v; }
  if (f.api_key !== KEY || sign(f) !== f.signature) return json(401, { error: { message: 'Invalid Signature' } });
  if (route === '/image/upload') {
    const fmt = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file?.type] ?? 'bin';
    if (!file || !(f.allowed_formats ?? '').split(',').includes(fmt)) return json(400, { error: { message: 'Image format not allowed' } });
    store.set(f.public_id, { format: fmt, data: Buffer.from(await file.arrayBuffer()) }); return json(200, { public_id: f.public_id, format: fmt, bytes: file.size });
  }
  if (route === '/image/destroy') return json(200, { result: store.delete(f.public_id) ? 'ok' : 'not found' });
  json(404, {});
}).listen(PORT, '0.0.0.0', () => console.log(`fake cloudinary on ${PORT}`));
