import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { createPlatformHandler } from './lib/platform-api.mjs';
import { loadWebEnvironment } from './lib/server-env.mjs';

const webDirectory = fileURLToPath(new URL('./', import.meta.url));
const repositoryDirectory = fileURLToPath(new URL('../', import.meta.url));
const environmentStatus = loadWebEnvironment({ webDirectory, repositoryDirectory });
if (environmentStatus.missing.length > 0) {
  console.warn(`Account services disabled; missing server configuration: ${environmentStatus.missing.join(', ')}. See web/.env.example.`);
}
const root = fileURLToPath(new URL('./public/', import.meta.url));
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000, max: 5 }) : null;
const opsPool = process.env.OPERATIONS_DATABASE_URL ? new Pool({ connectionString: process.env.OPERATIONS_DATABASE_URL, connectionTimeoutMillis: 3000, max: 5 }) : null;
const accountApi = createPlatformHandler({tenantPool:pool,opsPool,appOrigin:process.env.APP_ORIGIN,embeddedPreview:process.env.VEYRA_EMBEDDED_PREVIEW === '1',providerSettingsKey:process.env.VEYRA_PROVIDER_SETTINGS_KEY});
const port = Number(process.env.PORT || 3000);
const assets = new Map([['/', ['index.html', 'text/html; charset=utf-8']], ['/portal', ['portal.html', 'text/html; charset=utf-8']], ['/portal.css', ['portal.css', 'text/css; charset=utf-8']], ['/portal.js', ['portal.js', 'text/javascript; charset=utf-8']], ['/styles.css', ['styles.css', 'text/css; charset=utf-8']], ['/ops.css', ['ops.css', 'text/css; charset=utf-8']], ['/ops.js', ['ops.js', 'text/javascript; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']], ['/cinematic.js', ['cinematic.js', 'text/javascript; charset=utf-8']], ['/vendor/lenis.mjs', ['../node_modules/lenis/dist/lenis.mjs', 'text/javascript; charset=utf-8']], ['/favicon.svg', ['favicon.svg', 'image/svg+xml']], ['/og.png', ['og.png', 'image/png']]]);
const requests = new Map();
function reply(res, status, payload) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(payload)); }
function validText(v, min, max) { return typeof v === 'string' && v.trim().length >= min && v.trim().length <= max; }
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://local');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (await accountApi(req, res)) return;
    if (req.method === 'POST' && url.pathname === '/api/leads') {
      if (!pool) return reply(res, 503, { error: 'Demo requests are not configured yet. Please try again later.' });
      const remote = req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      // Best-effort process-local abuse protection; production needs a shared rate limiter.
      for (const [key, entry] of requests) if (entry.until < now) requests.delete(key);
      const entry = requests.get(remote) || { count: 0, until: now + 600_000 };
      if (++entry.count > 5) return reply(res, 429, { error: 'Too many requests. Please try again later.' });
      requests.set(remote, entry);
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return reply(res, 415, { error: 'Expected JSON.' });
      let chunks = ''; for await (const chunk of req) { chunks += chunk; if (chunks.length > 12_000) return reply(res, 413, { error: 'Request too large.' }); }
      let body; try { body = JSON.parse(chunks); } catch { return reply(res, 400, { error: 'Invalid request.' }); }
      if (!body || !validText(body.company, 2, 200) || !validText(body.name, 2, 200) || !validText(body.email, 3, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) || !validText(body.targets, 3, 4000) || body.attestation !== true || !['assisted', 'sandbox', 'either'].includes(body.preference)) return reply(res, 400, { error: 'Please complete all fields and confirm your authorization.' });
      await pool.query('INSERT INTO leads (id, company_name, contact_name, contact_email, target_description, authorization_attestation, demo_preference) VALUES ($1,$2,$3,$4,$5,true,$6)', [randomUUID(), body.company.trim(), body.name.trim(), body.email.trim(), body.targets.trim(), body.preference]);
      return reply(res, 201, { message: 'Request received. A member of our team will be in touch.' });
    }
    const asset = assets.get(url.pathname);
    if (req.method !== 'GET' || !asset) return reply(res, 404, { error: 'Not found.' });
    const data = await readFile(root + asset[0]);
    const revalidate = ['/', '/portal', '/portal.js', '/portal.css'].includes(url.pathname);
    res.writeHead(200, { 'content-type': asset[1], 'cache-control': revalidate ? 'no-cache' : 'public, max-age=3600' });
    res.end(data);
  } catch (err) { console.error('Request failed:', err instanceof Error ? err.message : 'unknown error'); if (!res.headersSent) reply(res, 503, { error: 'Service temporarily unavailable. Please try again later.' }); else res.destroy(); }
}).listen(port, '0.0.0.0', () => console.log(`VEYRA public site listening on ${port}`));
