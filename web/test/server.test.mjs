import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

let child, base;
before(async () => {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port) }; delete env.DATABASE_URL; delete env.OPERATIONS_DATABASE_URL; delete env.APP_ORIGIN; delete env.VEYRA_EMBEDDED_PREVIEW;
  child = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
    child.stdout.on('data', () => { clearTimeout(timer); resolve(); });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`server exited: ${code}`)); });
  });
});
after(() => child?.kill());
test('serves the public site and security headers', async () => {
  const res = await fetch(base); assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await res.text(), /Know what’s/);
});
test('lead requests fail explicitly without a configured database', async () => {
  const res = await fetch(`${base}/api/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ company:'Example', name:'Test User', email:'test@example.com', targets:'example.com', attestation:true, preference:'either' }) });
  assert.equal(res.status, 503); assert.match((await res.json()).error, /not configured/);
});
test('no anonymous agent endpoint exists', async () => {
  for (const path of ['/api/run', '/api/agent', '/api/sessions']) assert.equal((await fetch(base + path, { method:'POST' })).status, 404);
});
test('serves brand assets and blocks unlisted paths', async () => {
  assert.equal((await fetch(base + '/favicon.svg')).status, 200);
  assert.equal((await fetch(base + '/og.png')).status, 200);
  assert.equal((await fetch(base + '/server.mjs')).status, 404);
});

test('serves the cinematic module and smooth-scroll dependency', async () => {
  const module = await fetch(base + '/cinematic.js');
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /javascript/);
  assert.match(await module.text(), /sceneProgress/);
  const lenis = await fetch(base + '/vendor/lenis.mjs');
  assert.equal(lenis.status, 200);
  assert.match(lenis.headers.get('content-type'), /javascript/);
});

test('serves the illustrative operations and scripted FAQ assets', async () => {
  const page = await (await fetch(base)).text();
  assert.match(page, /ILLUSTRATIVE \/ NOT LIVE/);
  assert.match(page, /SCRIPTED ANSWERS/);
  assert.match(page, /NO SCAN RUNNING/);
  for (const asset of ['/ops.js', '/ops.css']) assert.equal((await fetch(base + asset)).status, 200);
});


test('portal is served but account APIs fail closed when unconfigured', async () => {
  const page = await fetch(base + '/portal'); assert.equal(page.status, 200); const html = await page.text(); assert.match(html, /Invitation only/i); assert.match(html, /portal\.js\?v=10/); assert.match(html, /portal\.css\?v=4/); assert.match(html, /mobile-sign-out/); assert.match(html, /cli-download-form/);
  const me = await fetch(base + '/api/auth/me'); assert.equal(me.status, 503); assert.match((await me.json()).error, /not configured/);
  for (const asset of ['/portal.js?v=10', '/portal.css?v=4']) {
    const res = await fetch(base + asset); assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-cache');
  }
});
