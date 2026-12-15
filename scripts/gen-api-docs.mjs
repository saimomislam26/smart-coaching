#!/usr/bin/env node
// Generates docs/api/API.md + Postman collection/environment from docs/api/endpoints.mjs
//   node scripts/gen-api-docs.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groups, meta } from '../docs/api/endpoints.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'api');
const BASES = { api: '{{baseUrl}}/api/v1', gatewayRoot: '{{baseUrl}}', authRoot: '{{authUrl}}' };
const baseOf = (e) => BASES[e.base ?? 'api'];
const J = (o) => JSON.stringify(o, null, 2);
const qs = (q) => (q ? '?' + Object.entries(q).map(([k, v]) => `${k}=${v}`).join('&') : '');

// ---------- Markdown ----------
const shellBase = { api: '$BASE/api/v1', gatewayRoot: '$BASE', authRoot: '$AUTH_URL' };
const curl = (e) => {
  const lines = [`curl -X ${e.method} "${shellBase[e.base ?? 'api']}${e.path.replace(/\{\{(\w+)\}\}/g, '$$$1')}${qs(e.query)}"`];
  if (e.auth === 'bearer') lines.push('  -H "Authorization: Bearer $TOKEN"');
  if (e.body !== undefined) { lines.push('  -H "Content-Type: application/json"'); lines.push(`  -d '${JSON.stringify(e.body)}'`); }
  return lines.join(' \\\n');
};

let md = `# ${meta.title}\n\n> Generated from \`docs/api/endpoints.mjs\` by \`node scripts/gen-api-docs.mjs\` — **edit the source, not this file.**\n> Postman: import \`smart-coaching.postman_collection.json\` + \`smart-coaching.postman_environment.json\` (run **Login** first; it stores the token).\n\n`;
md += meta.intro.map((l) => `- ${l}`).join('\n') + '\n\n';
md += `Shell variables used below: \`BASE=http://localhost:4100\`, \`AUTH_URL=http://localhost:4101\`, \`TOKEN=<access_token>\`.\n\n`;
md += `## Error format (all errors)\n\n\`\`\`json\n${J(meta.errorShape)}\n\`\`\`\n\n| HTTP | Codes | Meaning |\n|---|---|---|\n${meta.commonErrors.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} |`).join('\n')}\n\n`;
md += `## Demo accounts (dev only)\n\n| Who | Login | Password |\n|---|---|---|\n${meta.demo.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n\n`;
md += `## Index\n\n| Method | URL | Auth | Purpose |\n|---|---|---|---|\n`;
for (const g of groups) for (const e of g.items) md += `| ${e.method} | \`${e.path}\` | ${e.auth === 'bearer' ? (e.perm ?? 'login') : 'public'} | ${e.name} |\n`;
md += '\n';
for (const g of groups) {
  md += `## ${g.name}\n\n`;
  for (const e of g.items) {
    md += `### ${e.name}\n\n\`${e.method} ${e.path}${qs(e.query)}\` · ${e.auth === 'bearer' ? `🔒 token${e.perm ? ` · permission \`${e.perm}\`` : ''}` : '🌐 public'}\n\n`;
    if (e.desc) md += `${e.desc}\n\n`;
    md += `\`\`\`bash\n${curl(e)}\n\`\`\`\n\n`;
    if (e.body !== undefined) md += `**Body**\n\`\`\`json\n${J(e.body)}\n\`\`\`\n\n`;
    md += `**Response ${e.status}**${e.response ? `\n\`\`\`json\n${J(e.response)}\n\`\`\`` : ' (empty body)'}\n\n`;
    if (e.errors?.length) md += `**Errors:** ${e.errors.join(' · ')}\n\n`;
  }
}
writeFileSync(join(root, 'API.md'), md);

// ---------- Postman v2.1 ----------
const toUrl = (e) => {
  const raw = `${baseOf(e)}${e.path}${qs(e.query)}`;
  const base = baseOf(e);
  const host = [base.split('/')[0]];
  const path = (base.split('/').slice(1).join('/') + e.path).split('/').filter(Boolean);
  return { raw, host, path, ...(e.query ? { query: Object.entries(e.query).map(([key, value]) => ({ key, value })) } : {}) };
};
// Extra "save the id for the next request" scripts, so every {{variable}} in the collection gets filled by running the requests in order.
const first = (v, field = 'id') => `const d = pm.response.json().data; if (d && d[0]) pm.collectionVariables.set('${v}', d[0].${field});`;
const made = (v) => `pm.collectionVariables.set('${v}', pm.response.json().id);`;
const AUTO = {
  'POST /students/import': made('importJobId'), 'POST /teachers/import': made('importJobId'),
  'GET /import-jobs': first('importJobId'),
  'GET /batches/{{batchId}}/waiting-list': first('waitingId'),
  'POST /batches/{{batchId}}/schedule-rules': made('ruleId'),
  'GET /batches/{{batchId}}/schedule-rules': first('ruleId'),
  'GET /attendance/corrections': first('correctionId'), 'POST /attendance/corrections': made('correctionId'),
  'GET /teacher-leaves': first('leaveId'), 'POST /teacher-leaves': made('leaveId'),
  'GET /notify/notifications': first('notificationId'),
  'GET /notify/templates': first('templateKey', 'key'),
  'POST /billing/fee-assignments': `const j = pm.response.json(); const id = j.id || (j.data && j.data[0] && j.data[0].id); if (id) pm.collectionVariables.set('assignmentId', id);`,
  'GET /billing/fee-assignments': first('assignmentId'),
};
const autoScript = (e) => (e.save ? null : AUTO[`${e.method} ${e.path}`] ? [AUTO[`${e.method} ${e.path}`]] : null);
const item = (e) => ({
  name: e.name,
  request: {
    method: e.method,
    header: e.body !== undefined ? [{ key: 'Content-Type', value: 'application/json' }] : [],
    ...(e.body !== undefined ? { body: { mode: 'raw', raw: J(e.body), options: { raw: { language: 'json' } } } } : {}),
    url: toUrl(e),
    description: [e.desc, e.perm ? `Permission: ${e.perm}` : '', e.errors?.length ? `Errors: ${e.errors.join(' · ')}` : ''].filter(Boolean).join('\n\n'),
    auth: e.auth === 'bearer' ? { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] } : { type: 'noauth' },
  },
  ...((e.save || autoScript(e)) ? { event: [{ listen: 'test', script: { type: 'text/javascript', exec: e.save || autoScript(e) } }] } : {}),
  response: e.response !== undefined || e.status
    ? [{ name: `${e.status}`, originalRequest: { method: e.method, url: toUrl(e) }, status: String(e.status), code: e.status, header: [{ key: 'Content-Type', value: 'application/json' }], body: e.response ? J(e.response) : '' }]
    : [],
});
// every {{variable}} used by a request is declared up front (the ones a request fills in start empty); locale has a default
const usedVars = new Set([...JSON.stringify(groups).matchAll(/[{][{](\w+)[}][}]/g)].map((m) => m[1]));
const VARS = ['accessToken', 'refreshToken', ...[...usedVars].filter((v) => !['baseUrl', 'authUrl', 'locale', 'accessToken', 'refreshToken'].includes(v)).sort()];
const collection = {
  info: { name: 'Smart Coaching API', description: 'Generated from docs/api/endpoints.mjs. Import this file and the environment, then run "1. Sign in & session → Login" first (demo owner 01700000001 / Demo12345): it stores {{accessToken}}. Ids ({{batchId}}, {{studentId}}, …) are filled in automatically by the create / list requests, so run them top-down. A token that expired is renewed by "Refresh token".', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:4100' }, { key: 'authUrl', value: 'http://localhost:4101' },
    ...VARS.map((key) => ({ key, value: '' })), { key: 'locale', value: 'en' },
  ],
  item: groups.map((g) => ({ name: g.name, item: g.items.map(item) })),
};
writeFileSync(join(root, 'smart-coaching.postman_collection.json'), J(collection));
writeFileSync(join(root, 'smart-coaching.postman_environment.json'), J({
  name: 'Smart Coaching — local', _postman_variable_scope: 'environment',
  values: [{ key: 'baseUrl', value: 'http://localhost:4100', enabled: true }, { key: 'authUrl', value: 'http://localhost:4101', enabled: true }],
}));
console.log(`API.md + Postman collection written to ${root} (${groups.reduce((n, g) => n + g.items.length, 0)} endpoints)`);
