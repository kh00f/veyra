// Opt-in integration against a fresh, disposable PostgreSQL *cluster* only.
// The test creates roles and schema and intentionally does not delete anything.
// Never point this at a shared, production, or pre-existing cluster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import pg from 'pg';
import { createPlatformHandler } from '../lib/platform-api.mjs';
import { hashPassword } from '../lib/passwords.mjs';

const enabled=process.env.VEYRA_DISPOSABLE_POSTGRES === '1' && !!process.env.VEYRA_TEST_DATABASE_URL;

test('disposable PostgreSQL: migrations, real roles, authentication, isolation and concurrent suspension', {skip:!enabled, timeout:60000}, async()=>{
  const connectionString=process.env.VEYRA_TEST_DATABASE_URL;
  const admin=new pg.Client({connectionString}); await admin.connect();
  let server, tenantPool, opsPool;
  try {
    const guard=(await admin.query(`SELECT
      (SELECT count(*)::int FROM pg_roles WHERE rolname IN ('veyra_runtime','veyra_ops_runtime')) AS roles,
      (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')) AS objects`)).rows[0];
    if (guard.roles || guard.objects) throw new Error('Refusing to run: the disposable cluster must have no VEYRA roles or public schema objects.');
    const runtimePass=randomBytes(24).toString('hex'),opsPass=randomBytes(24).toString('hex');
    await admin.query(`CREATE ROLE veyra_runtime LOGIN NOINHERIT NOBYPASSRLS PASSWORD '${runtimePass}'`);
    await admin.query(`CREATE ROLE veyra_ops_runtime LOGIN NOINHERIT BYPASSRLS PASSWORD '${opsPass}'`);
    for(const file of ['001_leads.sql','002_tenant_foundation.sql','003_runtime_grants.sql','004_auth_staff.sql','005_operations_grants.sql','006_engagement_attestation.sql','007_staff_management.sql','008_manual_plan_reviews.sql','009_structured_plan_reviews.sql','010_provider_settings.sql','011_review_revisions.sql','012_client_provider_settings.sql','013_password_reset.sql']) await admin.query(await readFile(new URL(`../db/${file}`,import.meta.url),'utf8'));
    function roleUrl(user,password) {const url=new URL(connectionString);url.username=user;url.password=password;return url.toString();}
    tenantPool=new pg.Pool({connectionString:roleUrl('veyra_runtime',runtimePass)});opsPool=new pg.Pool({connectionString:roleUrl('veyra_ops_runtime',opsPass)});
    const adminId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', password='admin-test-password-123';
    await admin.query("INSERT INTO users (id,email,role) VALUES ($1,'admin@example.test','admin')",[adminId]);
    await admin.query('INSERT INTO web_credentials (user_id,password_hash,must_change_password) VALUES ($1,$2,false)',[adminId,await hashPassword(password)]);
    server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`,origin=base.replace('127.0.0.1','localhost');
    const handler=createPlatformHandler({tenantPool,opsPool,appOrigin:origin,providerSettingsKey:'b'.repeat(64),providerFetch:async()=>new Response(JSON.stringify({choices:[{message:{role:'assistant',content:'Fixture response, no scan.'}}]}),{status:200})});const portalAssets=new Map([['/portal',['../public/portal.html','text/html']],['/portal.js',['../public/portal.js','text/javascript']],['/portal.css',['../public/portal.css','text/css']]]);
    server.on('request',async(req,res)=>{if(await handler(req,res))return;const asset=portalAssets.get(new URL(req.url,'http://local').pathname);if(asset){res.writeHead(200,{'content-type':asset[1]});res.end(await readFile(new URL(asset[0],import.meta.url)));return;}res.writeHead(404);res.end();});
    async function call(path,{method='GET',data,session}={}) {
      const headers={origin};if(method==='POST')headers['content-type']='application/json';
      if(session){headers.cookie=session.cookie;headers['x-csrf-token']=session.csrf;}
      const response=await fetch(base+path,{method,headers,body:method==='POST'?JSON.stringify(data??{}):undefined});return {status:response.status,data:await response.json(),response};
    }
    async function login(email,password) {
      const r=await call('/api/auth/login',{method:'POST',data:{email,password}});
      if(r.status===200){const cookies=r.response.headers.getSetCookie();r.session={cookie:cookies.map(c=>c.split(';')[0]).join('; '),csrf:cookies.find(c=>c.startsWith('__Host-veyra_csrf=')).split(';')[0].split('=')[1]};}return r;
    }
    const root=await login('admin@example.test',password);assert.equal(root.status,200);const staff=root.session;
    const provider=await call('/api/staff/provider-settings',{method:'POST',session:staff,data:{model:'openrouter/free',apiKey:'sk-or-test-disposable-fixture'}});assert.equal(provider.status,200);assert.equal(provider.data.settings.keyUsable,true);assert.ok(!JSON.stringify(provider.data).includes('sk-or-test-disposable-fixture'));
    const cipher=(await admin.query('SELECT key_envelope FROM provider_settings')).rows[0].key_envelope;assert.ok(!cipher.includes('sk-or-test-disposable-fixture'));
    await assert.rejects(tenantPool.query('SELECT * FROM provider_settings'),/permission denied/);
    const tenantA=await call('/api/staff/tenants',{method:'POST',session:staff,data:{name:'Real PG tenant A',email:'a@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'real-fixture-key-a'}});assert.equal(tenantA.status,201);
    const tenantB=await call('/api/staff/tenants',{method:'POST',session:staff,data:{name:'Real PG tenant B',email:'b@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'real-fixture-key-b'}});assert.equal(tenantB.status,201);
    async function client(email){const temp=await login(email,'temporary-password-123');assert.equal(temp.status,200);assert.equal(temp.data.mustChangePassword,true);assert.equal((await call('/api/auth/change-password',{method:'POST',session:temp.session,data:{currentPassword:'temporary-password-123',newPassword:'personal-password-456'}})).status,200);const ready=await login(email,'personal-password-456');assert.equal(ready.status,200);return ready.session;}
    const a=await client('a@example.test'),b=await client('b@example.test');
    const eng=await call('/api/client/engagements',{method:'POST',session:a,data:{target:'example.test',inScope:['example.test'],outOfScope:[],authorizedBy:'Owner',authorizationRef:'contract',attestation:true}});assert.equal(eng.status,201);
    const eid=eng.data.engagement.id;assert.equal((await call(`/api/client/engagements/${eid}`,{session:b})).status,404);
    assert.equal((await call(`/api/staff/engagements/${eid}/review`,{method:'POST',session:staff,data:{decision:'approve',reason:'Reviewed'}})).status,200);
    const aRevision=(await call('/api/client/provider-settings',{session:a})).data.settings.revision,bRevision=(await call('/api/client/provider-settings',{session:b})).data.settings.revision;
    const assistant=await call('/api/client/assistant',{method:'POST',session:a,data:{engagementId:eid,messages:[{role:'user',content:'fixture prompt'}],consent:true,providerRevision:aRevision}});assert.equal(assistant.status,200);assert.equal(assistant.data.answer,'Fixture response, no scan.');assert.equal(assistant.data.executionEnabled,false);assert.equal((await call('/api/client/assistant',{method:'POST',session:b,data:{engagementId:eid,messages:[{role:'user',content:'fixture prompt'}],consent:true,providerRevision:bRevision}})).status,400);
    const providerPath='/api/client/provider-settings';
    assert.equal((await call(providerPath,{method:'POST',session:a,data:{action:'disconnect',password:'wrong'}})).status,400);
    assert.equal((await call(providerPath,{method:'POST',session:a,data:{action:'disconnect',password:'personal-password-456'}})).status,200);
    assert.equal((await call(`/api/staff/tenants/${tenantA.data.tenant.id}/users/${tenantA.data.tenant.userId}/provider`,{method:'POST',session:staff,data:{providerModel:'openrouter/free',providerKey:'admin-override-unique'}})).status,409);
    const own=await call(providerPath,{method:'POST',session:a,data:{action:'configure',provider:'deepseek',model:'deepseek-chat',apiKey:'own-deepseek-fixture',password:'personal-password-456'}});assert.equal(own.status,200);assert.equal(own.data.settings.ownership,'client');
    const direct=await call('/api/client/assistant',{method:'POST',session:a,data:{engagementId:eid,messages:[{role:'user',content:'second fixture'}],consent:true,providerRevision:own.data.settings.revision}});assert.equal(direct.status,200);
    await assert.rejects(tenantPool.query('SELECT * FROM client_provider_settings'),/permission denied/);
    if(process.env.VEYRA_TEST_BROWSER){
      const third=await call('/api/staff/tenants',{method:'POST',session:staff,data:{name:'Browser provider test',email:'browser@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'browser-owner-key-first'}});assert.equal(third.status,201);
      await client('browser@example.test');
      const {chromium}=await import('playwright-core');const browser=await chromium.launch({executablePath:process.env.VEYRA_TEST_BROWSER,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
      try{
        const page=await browser.newPage();page.on('dialog',dialog=>dialog.accept());
        await page.goto(origin+'/portal');await page.locator('#login-form [name=email]').fill('browser@example.test');await page.locator('#login-form [name=password]').fill('personal-password-456');await page.locator('#login-form button[type=submit]').click();
        await page.locator('[data-view="client-provider"]').click();await page.locator('#client-provider-status').getByText('openrouter/free',{exact:false}).waitFor();
        const switched=await call(`/api/staff/tenants/${third.data.tenant.id}/users/${third.data.tenant.userId}/provider`,{method:'POST',session:staff,data:{providerModel:'fixture/updated',providerKey:'browser-owner-key-second'}});assert.equal(switched.status,200);
        await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.locator('#client-provider-status').getByText('fixture/updated',{exact:false}).waitFor();
        await page.locator('#client-provider-disconnect [name=password]').fill('personal-password-456');await page.locator('#client-provider-disconnect button').click();await page.locator('#client-provider-status').getByText('No key connected.',{exact:false}).waitFor();
        const form=page.locator('#client-provider-form');await form.locator('[name=provider]').selectOption('deepseek');await form.locator('[name=apiKey]').fill('browser-own-deepseek-key');await form.locator('[name=password]').fill('personal-password-456');await form.locator('button').click();await page.locator('#client-provider-status').getByText('deepseek-chat',{exact:false}).waitFor();
        await page.reload();await page.locator('[data-view="client-provider"]').click();await page.locator('#client-provider-status').getByText('deepseek-chat',{exact:false}).waitFor();assert.equal(await page.locator('#client-provider-badge').textContent(),'CONNECTED');
        assert.equal((await call(`/api/staff/tenants/${third.data.tenant.id}/users/${third.data.tenant.userId}/provider`,{method:'POST',session:staff,data:{providerModel:'openrouter/free',providerKey:'override-browser-own'}})).status,409);
      }finally{await browser.close();}
    }
    const skill=await call('/api/client/skill-suggestions',{method:'POST',session:a,data:{engagementId:eid,task:'identify technology'}});assert.equal(skill.status,200);assert.equal(skill.data.suggestion.id,'recon/tech-fingerprinting');assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:b,data:{engagementId:eid,task:'identify technology'}})).status,400);
    const plan=await call('/api/client/manual-plans',{method:'POST',session:a,data:{engagementId:eid,intent:'Discuss scope',actions:'Proposed steps only'}});assert.equal(plan.status,201);
    assert.equal((await call('/api/client/manual-plans',{session:b})).data.plans.length,0);
    const reviews=await Promise.all(['endorsed','changes_requested'].map(decision=>call(`/api/staff/manual-plans/${plan.data.plan.id}/decision`,{method:'POST',session:staff,data:{decision,reason:'Reviewed'}})));
    assert.deepEqual(reviews.map(r=>r.status).sort(),[200,409]);
    assert.equal((await call('/api/client/manual-plans',{session:a})).data.plans.length,1);
    const structured=await call('/api/client/structured-plans',{method:'POST',session:a,data:{engagementId:eid,intent:'Review resource',actions:[{tool:'http_request',input:{url:'https://example.test/',method:'GET'}}]}});assert.equal(structured.status,201);
    assert.equal((await call('/api/client/structured-plans',{session:b})).data.plans.length,0);
    const dashboard=(await call('/api/client/dashboard',{session:a})).data.stats;assert.equal(dashboard.pending_structured,1);assert.equal(dashboard.engagement_statuses.active,1);assert.equal(dashboard.structured_statuses.pending,1);assert.deepEqual((await call('/api/client/dashboard',{session:b})).data.stats.engagement_statuses,{});
    const drift=await call('/api/client/structured-plans',{method:'POST',session:a,data:{engagementId:eid,intent:'Scope restore regression',actions:[{tool:'http_request',input:{url:'https://example.test/',method:'GET'}}]}});assert.equal(drift.status,201);
    await admin.query("UPDATE engagements SET target='elsewhere.test' WHERE id=$1",[eid]);await admin.query("UPDATE engagements SET target='example.test' WHERE id=$1",[eid]);
    assert.equal((await call('/api/client/structured-plans',{session:a})).data.plans.find(p=>p.id===drift.data.plan.id).status,'stale');
    assert.equal((await call(`/api/staff/structured-plans/${drift.data.plan.id}/decision`,{method:'POST',session:staff,data:{decision:'approved',reason:'Restored scope'}})).status,409);
    // The original plan is stale as well; create a fresh request for the concurrent review test.
    const freshPlan=await call('/api/client/structured-plans',{method:'POST',session:a,data:{engagementId:eid,intent:'Review fresh resource',actions:[{tool:'http_request',input:{url:'https://example.test/',method:'GET'}}]}});assert.equal(freshPlan.status,201);
    const sid=freshPlan.data.plan.id;
    const structuredReviews=await Promise.all(['approved','denied'].map(decision=>call(`/api/staff/structured-plans/${sid}/decision`,{method:'POST',session:staff,data:{decision,reason:'Reviewed'}})));
    assert.deepEqual(structuredReviews.map(r=>r.status).sort(),[200,409]);
    const state=(await call('/api/client/structured-plans',{session:a})).data.plans.find(p=>p.id===sid).status;
    if(state==='approved') {assert.equal((await call(`/api/staff/structured-plans/${sid}/revoke`,{method:'POST',session:staff,data:{reason:'Revoked'}})).status,200);assert.equal((await call('/api/client/structured-plans',{session:a})).data.plans.find(p=>p.id===sid).status,'revoked');}
    assert.equal((await call('/api/staff/dashboard',{session:staff})).status,200);
    assert.equal((await call(`/api/client/engagements/${eid}/report`,{method:'POST',session:a})).status,200);
    assert.equal((await call(`/api/client/engagements/${eid}/report`,{method:'POST',session:b})).status,404);
    const employee=await call('/api/staff/employees',{method:'POST',session:staff,data:{email:'employee@example.test',initialPassword:'temporary-password-123'}});assert.equal(employee.status,201);
    const e=await login('employee@example.test','temporary-password-123');assert.equal(e.status,200);
    assert.equal((await call('/api/auth/change-password',{method:'POST',session:e.session,data:{currentPassword:'temporary-password-123',newPassword:'employee-password-456'}})).status,200);
    const id=employee.data.employee.id;
    for(let i=0;i<3;i++){
      await admin.query('DELETE FROM login_rate_limits');
      const [attempt,suspend]=await Promise.all([login('employee@example.test','employee-password-456'),call(`/api/staff/employees/${id}/status`,{method:'POST',session:staff,data:{status:'suspended'}})]);
      assert.equal(suspend.status,200);assert.ok([200,401].includes(attempt.status));
      if(attempt.session)assert.equal((await call('/api/auth/me',{session:attempt.session})).status,401);
      assert.equal(Number((await admin.query('SELECT count(*) FROM web_sessions WHERE user_id=$1 AND revoked_at IS NULL',[id])).rows[0].count),0);
      assert.equal((await call(`/api/staff/employees/${id}/status`,{method:'POST',session:staff,data:{status:'active'}})).status,200);
    }
    await admin.query('DELETE FROM login_rate_limits');
    const current=await login('employee@example.test','employee-password-456');assert.equal(current.status,200);
    const [oldLogin,passwordChange]=await Promise.all([
      login('employee@example.test','employee-password-456'),
      call('/api/auth/change-password',{method:'POST',session:current.session,data:{currentPassword:'employee-password-456',newPassword:'employee-new-password-789'}}),
    ]);
    assert.equal(passwordChange.status,200);assert.ok([200,401].includes(oldLogin.status));
    if(oldLogin.session) assert.equal((await call('/api/auth/me',{session:oldLogin.session})).status,401);
    assert.equal((await login('employee@example.test','employee-password-456')).status,401);
    assert.equal((await login('employee@example.test','employee-new-password-789')).status,200);
    const tenantId=tenantB.data.tenant.id, clientId=tenantB.data.tenant.userId;
    for(let i=0;i<3;i++){
      await admin.query('DELETE FROM login_rate_limits');
      const [attempt,suspend]=await Promise.all([login('b@example.test','personal-password-456'),call(`/api/staff/tenants/${tenantId}/users/${clientId}/status`,{method:'POST',session:staff,data:{status:'suspended'}})]);
      assert.equal(suspend.status,200);assert.ok([200,401].includes(attempt.status));
      if(attempt.session)assert.equal((await call('/api/auth/me',{session:attempt.session})).status,401);
      assert.equal(Number((await admin.query('SELECT count(*) FROM web_sessions WHERE user_id=$1 AND revoked_at IS NULL',[clientId])).rows[0].count),0);
      assert.equal((await call(`/api/staff/tenants/${tenantId}/users/${clientId}/status`,{method:'POST',session:staff,data:{status:'active'}})).status,200);
    }
    await admin.query('DELETE FROM login_rate_limits');
    const [tenantLogin,tenantSuspension]=await Promise.all([login('b@example.test','personal-password-456'),call(`/api/staff/tenants/${tenantId}/status`,{method:'POST',session:staff,data:{status:'suspended'}})]);
    assert.equal(tenantSuspension.status,200);assert.ok([200,401].includes(tenantLogin.status));
    if(tenantLogin.session)assert.equal((await call('/api/auth/me',{session:tenantLogin.session})).status,401);
    assert.equal(Number((await admin.query('SELECT count(*) FROM web_sessions WHERE user_id=$1 AND revoked_at IS NULL',[clientId])).rows[0].count),0);
    assert.equal((await call(`/api/staff/tenants/${tenantId}/status`,{method:'POST',session:staff,data:{status:'active'}})).status,200);
    assert.equal((await call('/api/auth/me',{session:a})).status,200);
    // No tenant context means forced RLS exposes no rows on a pooled connection.
    const runtime=await tenantPool.connect();try{assert.equal((await runtime.query('SELECT * FROM engagements')).rows.length,0);}finally{runtime.release();}
  } finally { if(server)await new Promise(r=>server.close(r)); if(tenantPool)await tenantPool.end();if(opsPool)await opsPool.end();await admin.end(); }
});
