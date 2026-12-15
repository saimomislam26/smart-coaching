// Stand-in for the EmailJS REST API: records every message so a test can read what would have been emailed.
// Usage: node fake-emailjs.mjs   (port 9098)   GET /__sent → all messages, DELETE /__sent → clear. See README.md.
import http from 'node:http';
const sent = []; const PORT = Number(process.env.PORT ?? 9098);
http.createServer((req, res) => {
  let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => {
    if (req.url === '/__sent') { if (req.method === 'DELETE') sent.length = 0; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(sent)); }
    if (req.url === '/api/v1.0/email/send' && req.method === 'POST') {
      const b = JSON.parse(d || '{}');
      if (b.service_id !== 'svc' || b.template_id !== 'tpl' || b.user_id !== 'pub' || b.accessToken !== 'priv') { res.writeHead(403); return res.end('The Public Key is invalid'); }
      sent.push({ at: new Date().toISOString(), ...b.template_params }); res.writeHead(200); return res.end('OK');
    }
    res.writeHead(404); res.end();
  });
}).listen(PORT, '0.0.0.0', () => console.log(`fake emailjs on ${PORT}`));
