import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '../lib/passwords.mjs';
import { createPlatformHandler, createOperationsStore } from '../lib/platform-api.mjs';

let db, server, base, origin, admin, clientA, clientB, tenantA, tenantB, engagementId, clientAId;
const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const employeeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const leadId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const adminPassword = 'a-secure-admin-password';
let queue = Promise.resolve();
let providerRequests=[], providerFails=false, providerGate=null;
async function fakeProvider(url,options) {
  providerRequests.push({url,body:JSON.parse(options.body),authorization:options.headers.authorization,providerKey:options.headers['x-api-key']});
  if(providerGate)await providerGate;
  if(providerFails)return new Response('unavailable',{status:503});
  if(url==='https://api.anthropic.com/v1/messages')return new Response(JSON.stringify({role:'assistant',content:[{type:'text',text:'Fixture response, no scan.'}]}),{status:200,headers:{'content-type':'application/json'}});
  return new Response(JSON.stringify({choices:[{message:{role:'assistant',content:'Fixture response, no scan.'}}]}),{status:200,headers:{'content-type':'application/json'}});
}
// Serialize this embedded test connection and use real Postgres roles/RLS.
function pool(role) {
  return {async connect() {
    const previous = queue; let unlock; queue = new Promise(resolve => { unlock = resolve; }); await previous;
    try { await db.exec(`SET ROLE ${role}`); } catch (e) { unlock(); throw e; }
    return { query:(sql,args)=>db.query(sql,args), release() { db.exec('RESET ROLE').then(unlock, unlock); } };
  }};
}
async function call(path,{method='GET',data,session,csrf=true,requestOrigin=origin}={}) {
  const headers = {origin:requestOrigin};
  if (method === 'POST') headers['content-type']='application/json';
  if (session) { headers.cookie=session.cookie; if (csrf) headers['x-csrf-token']=session.csrf; }
  const response = await fetch(base+path,{method,headers,body:method === 'POST' ? JSON.stringify(data ?? {}) : undefined});
  return {response,data:await response.json()};
}
async function login(email,password) {
  const result=await call('/api/auth/login',{method:'POST',data:{email,password}});
  if (result.response.status !== 200) return result;
  const cookies=result.response.headers.getSetCookie();
  const cookie=cookies.map(c=>c.split(';')[0]).join('; ');
  const csrf=cookies.find(c=>c.startsWith('__Host-veyra_csrf=')).split(';')[0].split('=')[1];
  return {...result,session:{cookie,csrf},setCookies:cookies};
}
async function download(path,{data,session,csrf=true,requestOrigin=origin}={}) {
  const headers={origin:requestOrigin,'content-type':'application/json'};
  if(session){headers.cookie=session.cookie;if(csrf)headers['x-csrf-token']=session.csrf;}
  const response=await fetch(base+path,{method:'POST',headers,body:JSON.stringify(data??{})});
  return {response,bytes:Buffer.from(await response.arrayBuffer())};
}
async function provision(name,email) {
  return call('/api/staff/tenants',{method:'POST',session:admin,data:{name,email,initialPassword:'temporary-password-123',providerModel:'fixture/model',providerKey:`fixture-key-${email}`}});
}
async function changeTemporary(email) {
  const temp=await login(email,'temporary-password-123'); assert.equal(temp.response.status,200);
  assert.equal(temp.data.mustChangePassword,true);
  assert.equal((await call('/api/client/engagements',{session:temp.session})).response.status,403);
  const changed=await call('/api/auth/change-password',{method:'POST',session:temp.session,data:{currentPassword:'temporary-password-123',newPassword:'changed-password-456'}});
  assert.equal(changed.response.status,200);
  assert.equal((await call('/api/auth/me',{session:temp.session})).response.status,401);
  const ready=await login(email,'changed-password-456'); assert.equal(ready.response.status,200); return ready.session;
}
before(async () => {
  db=await PGlite.create();
  for (const name of ['001_leads.sql','002_tenant_foundation.sql','004_auth_staff.sql']) await db.exec(await readFile(new URL(`../db/${name}`,import.meta.url),'utf8'));
  await db.exec('CREATE ROLE veyra_runtime NOINHERIT NOBYPASSRLS; CREATE ROLE veyra_ops_runtime NOINHERIT BYPASSRLS');
  for (const name of ['003_runtime_grants.sql','005_operations_grants.sql','006_engagement_attestation.sql','007_staff_management.sql','008_manual_plan_reviews.sql','009_structured_plan_reviews.sql','010_provider_settings.sql','011_review_revisions.sql','012_client_provider_settings.sql','013_password_reset.sql']) await db.exec(await readFile(new URL(`../db/${name}`,import.meta.url),'utf8'));
  await db.query("INSERT INTO users (id,email,role) VALUES ($1,'admin@example.test','admin')",[adminId]);
  await db.query('INSERT INTO web_credentials (user_id,password_hash,must_change_password) VALUES ($1,$2,false)',[adminId,await hashPassword(adminPassword)]);
  await db.query("INSERT INTO users (id,email,role) VALUES ($1,'employee@example.test','employee')",[employeeId]);
  await db.query('INSERT INTO web_credentials (user_id,password_hash,must_change_password) VALUES ($1,$2,false)',[employeeId,await hashPassword('employee-secure-password')]);
  await db.query("INSERT INTO leads (id,company_name,contact_name,contact_email,target_description,authorization_attestation,demo_preference) VALUES ($1,'Lead Co','Contact','lead@example.test','lead.test',true,'either')",[leadId]);
  server=createServer(); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base=`http://127.0.0.1:${server.address().port}`; origin=base.replace('127.0.0.1','localhost');
  const api=createPlatformHandler({tenantPool:pool('veyra_runtime'),opsPool:pool('veyra_ops_runtime'),appOrigin:origin,providerSettingsKey:'a'.repeat(64),providerFetch:fakeProvider});
  server.on('request',async(req,res)=>{ if (!await api(req,res)) {res.writeHead(404);res.end();} });
});
after(async()=>{await new Promise(resolve=>server.close(resolve));await queue;await db.close();});

test('sign-in is protected, uses secure session cookies and fails closed', async()=>{
  assert.equal((await call('/api/auth/me')).response.status,401);
  assert.equal((await call('/api/auth/login',{method:'POST',data:{email:'admin@example.test',password:adminPassword},requestOrigin:'https://evil.example'})).response.status,403);
  assert.equal((await login('admin@example.test','wrong-password')).response.status,401);
  const result=await login('admin@example.test',adminPassword); assert.equal(result.response.status,200); admin=result.session;
  assert.equal(Object.hasOwn(result.data,'previewSession'),false);
  assert.match(result.setCookies[0],/HttpOnly/);assert.match(result.setCookies[0],/Secure/);assert.match(result.setCookies[0],/SameSite=Strict/);
  assert.equal((await call('/api/auth/me',{session:admin})).data.user.role,'admin');
  assert.equal((await call('/api/staff/tenants',{method:'POST',session:admin,csrf:false,data:{}})).response.status,403);
});

test('embedded sandbox cookies are explicit, partitioned, CSRF-protected and restricted to preview origins',async()=>{
  assert.throws(()=>createPlatformHandler({appOrigin:'https://production.example.com',embeddedPreview:true}),/non-production E2B/);
  assert.throws(()=>createPlatformHandler({appOrigin:'http://localhost',embeddedPreview:true}),/non-production E2B/);
  const previewOrigin='https://3000-fake-sandbox.e2b.app';
  const oldNodeEnv=process.env.NODE_ENV;
  try { process.env.NODE_ENV='production'; assert.throws(()=>createPlatformHandler({appOrigin:previewOrigin,embeddedPreview:true}),/non-production E2B/); }
  finally { if(oldNodeEnv===undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV=oldNodeEnv; }
  const handler=createPlatformHandler({tenantPool:pool('veyra_runtime'),opsPool:pool('veyra_ops_runtime'),appOrigin:previewOrigin,embeddedPreview:true});
  const previewServer=createServer();await new Promise(resolve=>previewServer.listen(0,'127.0.0.1',resolve));
  previewServer.on('request',async(req,res)=>{if(!await handler(req,res)){res.writeHead(404);res.end();}});
  const url=`http://127.0.0.1:${previewServer.address().port}`;
  try {
    const result=await fetch(url+'/api/auth/login',{method:'POST',headers:{origin:previewOrigin,'content-type':'application/json'},body:JSON.stringify({email:'admin@example.test',password:adminPassword})});
    assert.equal(result.status,200);const previewData=await result.json(),previewAuth=previewData.previewSession;assert.match(previewAuth.token,/^[A-Za-z0-9_-]{43}$/);assert.match(previewAuth.csrf,/^[A-Za-z0-9_-]{43}$/);const headers=result.headers.getSetCookie();assert.equal(headers.length,4);
    assert.ok(headers.slice(0,2).every(h=>/Max-Age=0/.test(h)&&/SameSite=Strict/.test(h)));
    const active=headers.slice(2);assert.ok(active.every(h=>/Secure/.test(h)&&/SameSite=None/.test(h)&&/Partitioned/.test(h)));assert.match(active[0],/HttpOnly/);
    const cookie=active.map(c=>c.split(';')[0]).join('; '),csrf=active[1].split(';')[0].split('=')[1];
    assert.equal((await fetch(url+'/api/auth/me',{headers:{cookie}})).status,200);
    // A browser that blocks all third-party cookies can still use the
    // sandbox-only per-tab bearer; production must refuse that transport.
    const previewHeader={'x-veyra-preview-session':previewAuth.token};
    assert.equal((await fetch(url+'/api/auth/me',{headers:{...previewHeader}})).status,200);
    assert.equal((await fetch(url+'/api/auth/me',{headers:{...previewHeader,cookie:'__Host-veyra_session=stale'}})).status,200);
    assert.equal((await fetch(base+'/api/auth/me',{headers:{...previewHeader}})).status,401);
    assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{...previewHeader,origin:previewOrigin,'content-type':'application/json'},body:'{}'})).status,403);
    assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{...previewHeader,origin:'https://evil.example','x-csrf-token':previewAuth.csrf,'content-type':'application/json'},body:'{}'})).status,403);

    assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{cookie,origin:previewOrigin,'content-type':'application/json'},body:'{}'})).status,403);
    assert.equal((await fetch(url+'/api/auth/logout',{method:'POST',headers:{cookie,origin:'https://evil.example','x-csrf-token':csrf,'content-type':'application/json'},body:'{}'})).status,403);
    const logout=await fetch(url+'/api/auth/logout',{method:'POST',headers:{...previewHeader,origin:previewOrigin,'x-csrf-token':previewAuth.csrf,'content-type':'application/json'},body:'{}'});
    assert.equal(logout.status,200);assert.equal(logout.headers.getSetCookie().length,4);assert.ok(logout.headers.getSetCookie().every(h=>/Max-Age=0/.test(h)));
    assert.equal((await fetch(url+'/api/auth/me',{headers:{...previewHeader}})).status,401);
  } finally {await new Promise(resolve=>previewServer.close(resolve));}
});

test('admin provisions isolated clients, who must change initial passwords',async()=>{
  let result=await provision('Tenant A','a@example.test');assert.equal(result.response.status,201);tenantA=result.data.tenant.id;clientAId=result.data.tenant.userId;
  result=await provision('Tenant B','b@example.test');assert.equal(result.response.status,201);tenantB=result.data.tenant.id;
  clientA=await changeTemporary('a@example.test');clientB=await changeTemporary('b@example.test');
  assert.equal((await call('/api/staff/tenants',{session:clientA})).response.status,403);
  assert.equal((await call('/api/client/engagements',{session:admin})).response.status,403);
});

test('client password-reset requests notify admins; admin reset revokes sessions and enforces a new password',async()=>{
  const created=await call(`/api/staff/tenants/${tenantA}/users`,{method:'POST',session:admin,data:{email:'reset@example.test',initialPassword:'temporary-password-123',providerModel:'fixture/model',providerKey:'fixture-key-reset@example.test'}});
  assert.equal(created.response.status,201);const resetUserId=created.data.user.id;
  const resetClient=await changeTemporary('reset@example.test');
  assert.equal((await call('/api/client/password-reset-request',{method:'POST',session:resetClient,csrf:false,data:{}})).response.status,403);
  const request=await call('/api/client/password-reset-request',{method:'POST',session:resetClient,data:{}});
  assert.equal(request.response.status,200);assert.equal(request.data.requested,true);assert.ok(request.data.requestedAt);
  const seats=(await call(`/api/staff/tenants/${tenantA}/users`,{session:admin})).data.users;
  assert.equal(seats.find(seat=>seat.id===resetUserId).password_reset_requested_at,request.data.requestedAt);
  const repeated=await call('/api/client/password-reset-request',{method:'POST',session:resetClient,data:{}});
  assert.equal(repeated.response.status,200);assert.equal(repeated.data.requestedAt,request.data.requestedAt);
  const employee=await login('employee@example.test','employee-secure-password');
  assert.equal((await call(`/api/staff/tenants/${tenantA}/users/${resetUserId}/password-reset`,{method:'POST',session:employee.session,data:{}})).response.status,403);
  const activeSession=await login('reset@example.test','changed-password-456');assert.equal(activeSession.response.status,200);
  assert.equal((await call(`/api/staff/tenants/${tenantA}/users/${resetUserId}/password-reset`,{method:'POST',session:admin,data:{newPassword:'owner-must-not-set-this'}})).response.status,400);
  const reset=await call(`/api/staff/tenants/${tenantA}/users/${resetUserId}/password-reset`,{method:'POST',session:admin,data:{}});
  assert.equal(reset.response.status,200);
  assert.equal((await call('/api/auth/me',{session:resetClient})).response.status,401);
  assert.equal((await call('/api/auth/me',{session:activeSession.session})).response.status,401);
  const cleared=(await call(`/api/staff/tenants/${tenantA}/users`,{session:admin})).data.users.find(seat=>seat.id===resetUserId);
  assert.equal(cleared.password_reset_requested_at,null);
  const oldPassword=await login('reset@example.test','changed-password-456');
  assert.equal(oldPassword.response.status,200);assert.equal(oldPassword.data.mustChangePassword,true);
  assert.equal((await call('/api/client/engagements',{session:oldPassword.session})).response.status,403);
  const changed=await call('/api/auth/change-password',{method:'POST',session:oldPassword.session,data:{currentPassword:'changed-password-456',newPassword:'new-personal-password-789'}});
  assert.equal(changed.response.status,200);
  const signedIn=await login('reset@example.test','new-personal-password-789');
  assert.equal(signedIn.response.status,200);assert.equal(signedIn.data.mustChangePassword,false);
});

test('OpenRouter settings are admin-only, encrypted, audited and never returned',async()=>{
  const path='/api/staff/provider-settings', secret='sk-or-test-sensitive-fixture-123456';
  const employee=await login('employee@example.test','employee-secure-password');assert.equal(employee.response.status,200);
  for(const session of [employee.session,clientA]) {
    assert.equal((await call(path,{session})).response.status,403);
    assert.equal((await call(path,{method:'POST',session,data:{model:'openrouter/free',apiKey:secret}})).response.status,403);
  }
  assert.equal((await call(path)).response.status,401);
  assert.equal((await call(path,{method:'POST',session:admin,csrf:false,data:{model:'openrouter/free',apiKey:secret}})).response.status,403);
  assert.equal((await call(path,{method:'POST',session:admin,requestOrigin:'https://evil.example',data:{model:'openrouter/free',apiKey:secret}})).response.status,403);
  assert.equal((await call(path,{method:'POST',session:admin,data:{model:'https://evil.test/?key=x',apiKey:secret}})).response.status,400);
  assert.equal((await call(path,{method:'POST',session:admin,data:{model:'openrouter/free',apiKey:secret,clearKey:true}})).response.status,400);
  let r=await call(path,{method:'POST',session:admin,data:{model:'openrouter/free',apiKey:secret}});assert.equal(r.response.status,200);assert.equal(r.data.settings.keyConfigured,true);assert.equal(r.data.settings.keyUsable,true);assert.equal(r.data.settings.executionEnabled,false);assert.ok(!JSON.stringify(r.data).includes(secret));
  await queue;const stored=(await db.query('SELECT key_envelope FROM provider_settings')).rows[0].key_envelope;assert.ok(!stored.includes(secret));assert.match(stored,/^v1\./);
  await db.exec('SET ROLE veyra_runtime');try {await assert.rejects(db.query('SELECT * FROM provider_settings'),/permission denied/);} finally {await db.exec('RESET ROLE');}
  r=await call(path,{session:admin});assert.equal(r.response.status,200);assert.ok(!JSON.stringify(r.data).includes(secret));assert.ok(!JSON.stringify(r.data).includes(stored));
  r=await call(path,{method:'POST',session:admin,data:{model:'other/model'}});assert.equal(r.response.status,200);assert.equal(r.data.settings.model,'other/model');
  await queue;assert.equal((await db.query('SELECT key_envelope FROM provider_settings')).rows[0].key_envelope,stored);
  const audits=(await db.query("SELECT data FROM platform_events WHERE action='provider.openrouter.settings'")).rows;assert.ok(audits.length>=2);assert.ok(!JSON.stringify(audits).includes(secret));assert.ok(!JSON.stringify(audits).includes(stored));
  await db.exec('REVOKE INSERT ON platform_events FROM veyra_ops_runtime');
  try {r=await call(path,{method:'POST',session:admin,data:{model:'changed/model',apiKey:'replacement-key-fixture-123'}});assert.equal(r.response.status,503);}
  finally {await queue;await db.exec('GRANT INSERT ON platform_events TO veyra_ops_runtime');}
  await queue;const after=(await db.query('SELECT model,key_envelope FROM provider_settings')).rows[0];assert.equal(after.model,'other/model');assert.equal(after.key_envelope,stored);
  r=await call(path,{method:'POST',session:admin,data:{model:'other/model',clearKey:true}});assert.equal(r.response.status,200);assert.equal(r.data.settings.keyConfigured,false);
  await queue;await db.exec('DELETE FROM login_rate_limits');
});

test('client attests, staff reviews, and tenant B cannot guess tenant A records',async()=>{
  const engagement={target:'example.test',inScope:['example.test'],outOfScope:[],authorizedBy:'Owner',authorizationRef:'contract-1',attestation:true};
  assert.equal((await call('/api/client/engagements',{method:'POST',session:clientA,data:{...engagement,attestation:false}})).response.status,400);
  const created=await call('/api/client/engagements',{method:'POST',session:clientA,data:engagement}); assert.equal(created.response.status,201); engagementId=created.data.engagement.id;
  assert.equal(created.data.engagement.status,'pending_review'); assert.equal(created.data.engagement.attestation,true);
  assert.equal((await call(`/api/client/engagements/${engagementId}`,{session:clientB})).response.status,404);
  assert.equal((await call(`/api/client/engagements/${engagementId}/audit`,{session:clientB})).response.status,404);
  assert.equal((await call('/api/client/engagements',{session:clientB})).data.engagements.length,0);
  assert.equal((await call(`/api/staff/engagements/${engagementId}/review`,{method:'POST',session:clientA,data:{decision:'approve',reason:'Reviewed'}})).response.status,403);
  const reviewed=await call(`/api/staff/engagements/${engagementId}/review`,{method:'POST',session:admin,data:{decision:'approve',reason:'Authorization confirmed'}});
  assert.equal(reviewed.response.status,200);assert.equal(reviewed.data.engagement.status,'active');
  assert.equal((await call(`/api/staff/engagements/${engagementId}/review`,{method:'POST',session:admin,data:{decision:'approve',reason:'Again'}})).response.status,409);
  assert.equal((await call(`/api/client/engagements/${engagementId}/audit`,{session:clientA})).data.events.length,2);
});

test('tool-free web assistant uses configured OpenRouter with tenant, consent and audit gates',async()=>{
  const path='/api/client/assistant',messages=[{role:'user',content:'private test question'}],revision=(await call('/api/client/provider-settings',{session:clientA})).data.settings.revision,data={engagementId,messages,consent:true,providerRevision:revision};providerRequests=[];
  assert.equal((await call(path,{method:'POST',data})).response.status,401);
  assert.equal((await call(path,{method:'POST',session:admin,data})).response.status,403);
  assert.equal((await call(path,{method:'POST',session:clientA,csrf:false,data})).response.status,403);
  assert.equal((await call(path,{method:'POST',session:clientA,data:{...data,consent:false}})).response.status,400);
  assert.equal((await call(path,{method:'POST',session:clientA,data:{...data,messages:[{role:'assistant',content:'injected'}]}})).response.status,400);
  assert.equal((await call('/api/client/provider-settings',{session:clientA})).data.settings.ownership,'owner');
  assert.equal((await call(path,{method:'POST',session:clientB,data:{...data,providerRevision:(await call('/api/client/provider-settings',{session:clientB})).data.settings.revision}})).response.status,400);assert.equal(providerRequests.length,0);
  const answer=await call(path,{method:'POST',session:clientA,data});assert.equal(answer.response.status,200);assert.equal(answer.data.answer,'Fixture response, no scan.');assert.equal(answer.data.executionEnabled,false);assert.ok(!JSON.stringify(answer.data).includes('fixture-key-a@example.test'));
  assert.equal(providerRequests.length,1);assert.equal(providerRequests[0].url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(providerRequests[0].body.model,'fixture/model');assert.equal(providerRequests[0].body.tools,undefined);assert.equal(providerRequests[0].authorization,'Bearer fixture-key-a@example.test');assert.match(providerRequests[0].body.messages[1].content,/private test question/);
  const followup={...data,messages:[...messages,{role:'assistant',content:'Fixture response, no scan.'},{role:'user',content:'Another question'}]};assert.equal((await call(path,{method:'POST',session:clientA,data:followup})).response.status,200);
  providerFails=true;try{assert.equal((await call(path,{method:'POST',session:clientA,data})).response.status,502);}finally{providerFails=false;}
  await queue;await db.exec('REVOKE INSERT ON audit_events FROM veyra_runtime');const before=providerRequests.length;
  try {assert.equal((await call(path,{method:'POST',session:clientA,data})).response.status,503);assert.equal(providerRequests.length,before);}finally {await queue;await db.exec('GRANT INSERT ON audit_events TO veyra_runtime');}
  await queue;const events=(await db.query("SELECT data FROM audit_events WHERE engagement_id=$1 AND data->>'action' LIKE 'assistant.%'",[engagementId])).rows;assert.equal(events.length,6);assert.ok(!JSON.stringify(events).includes('private test question'));assert.ok(!JSON.stringify(events).includes('Fixture response'));assert.ok(!JSON.stringify(events).includes('fixture-key-a@example.test'));assert.ok(events.some(x=>x.data.action==='assistant.failed'));
  for(let i=0;i<6;i++)assert.equal((await call(path,{method:'POST',session:clientA,data})).response.status,200);
  const beforeLimit=providerRequests.length;assert.equal((await call(path,{method:'POST',session:clientA,data})).response.status,429);assert.equal(providerRequests.length,beforeLimit);
  await queue;await db.exec('DELETE FROM login_rate_limits');
  let release;providerGate=new Promise(resolve=>{release=resolve;});const pending=call(path,{method:'POST',session:clientA,data});
  try {
    for(let i=0;i<100 && providerRequests.length===beforeLimit;i++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(providerRequests.length,beforeLimit+1);assert.equal((await call('/api/auth/logout',{method:'POST',session:clientA})).response.status,200);
  } finally {release();providerGate=null;}
  const revoked=await pending;assert.equal(revoked.response.status,401);assert.ok(!JSON.stringify(revoked.data).includes('Fixture response'));
  const renewed=await login('a@example.test','changed-password-456');assert.equal(renewed.response.status,200);clientA=renewed.session;
  assert.equal((await call('/api/staff/provider-settings',{method:'POST',session:admin,data:{model:'openrouter/free',clearKey:true}})).response.status,200);
  await queue;await db.exec('DELETE FROM login_rate_limits');
});

test('per-account providers isolate credentials and require password for client control',async()=>{
  const path='/api/client/provider-settings',password='changed-password-456',duplicate='fixture-key-b@example.test';
  let result=await call(path,{session:clientA});assert.equal(result.response.status,200);assert.equal(result.data.settings.ownership,'owner');assert.equal(result.data.settings.provider,'openrouter');assert.ok(!JSON.stringify(result.data).includes('fixture-key'));
  assert.equal((await call('/api/client/cli-download',{method:'POST',session:clientA,data:{password,providerRevision:result.data.settings.revision,confirmed:true}})).response.status,409);
  assert.equal((await call('/api/client/cli-download',{method:'POST',session:clientA,csrf:false,data:{password,providerRevision:result.data.settings.revision,confirmed:true}})).response.status,403);
  const list=(await call(`/api/staff/tenants/${tenantA}/users`,{session:admin})).data.users;assert.equal(list.find(x=>x.id===clientAId).ownership,'owner');assert.ok(!JSON.stringify(list).includes('fixture-key'));
  assert.equal((await call(path,{method:'POST',session:clientA,csrf:false,data:{action:'disconnect',password}})).response.status,403);
  assert.equal((await call(path,{method:'POST',session:clientA,data:{action:'disconnect',password:'incorrect'}})).response.status,400);
  assert.equal((await call(path,{method:'POST',session:clientA,data:{action:'configure',provider:'anthropic',model:'claude-test',apiKey:'own-anthropic-key-123',password}})).response.status,409);
  await queue;await db.exec('REVOKE INSERT ON platform_events FROM veyra_ops_runtime');
  try{assert.equal((await call(path,{method:'POST',session:clientA,data:{action:'disconnect',password}})).response.status,503);}finally{await queue;await db.exec('GRANT INSERT ON platform_events TO veyra_ops_runtime');}
  assert.equal((await call(path,{session:clientA})).data.settings.configured,true);
  await queue;await db.exec('DELETE FROM login_rate_limits');
  assert.equal((await call(path,{method:'POST',session:clientA,data:{action:'disconnect',password}})).response.status,200);
  assert.equal((await call(`/api/staff/tenants/${tenantA}/users/${clientAId}/provider`,{method:'POST',session:admin,data:{providerModel:'openrouter/free',providerKey:'owner-override-fixture'}})).response.status,409);
  assert.equal((await call(`/api/staff/tenants/${tenantA}/users/${clientAId}/provider/disconnect`,{method:'POST',session:admin})).response.status,409);
  assert.equal((await call(path,{method:'POST',session:clientA,data:{action:'configure',provider:'anthropic',model:'claude-test',apiKey:duplicate,password}})).response.status,409);
  result=await call(path,{method:'POST',session:clientA,data:{action:'configure',provider:'anthropic',model:'claude-test',apiKey:'own-anthropic-key-123',password}});assert.equal(result.response.status,200);assert.equal(result.data.settings.ownership,'client');assert.equal(result.data.settings.provider,'anthropic');assert.ok(!JSON.stringify(result.data).includes('own-anthropic-key'));
  const exportPath='/api/client/cli-download',exportData={password,providerRevision:result.data.settings.revision,confirmed:true};
  assert.equal((await call(exportPath,{method:'POST',session:admin,data:exportData})).response.status,403);
  assert.equal((await call(exportPath,{method:'POST',session:clientA,data:{...exportData,password:'incorrect'}})).response.status,400);
  assert.equal((await call(exportPath,{method:'POST',session:clientA,data:{...exportData,providerRevision:'00000000-0000-4000-8000-000000000000'}})).response.status,409);
  const downloaded=await download(exportPath,{session:clientA,data:exportData});
  assert.equal(downloaded.response.status,200);assert.equal(downloaded.response.headers.get('content-type'),'application/gzip');assert.equal(downloaded.response.headers.get('cache-control'),'no-store, private');assert.ok(downloaded.response.headers.get('content-disposition').includes('veyra-cli-0.1.0.tar.gz'));
  const archiveText=(await import('node:zlib')).gunzipSync(downloaded.bytes);
  assert.ok(archiveText.includes(Buffer.from(Buffer.from('own-anthropic-key-123').toString('base64'))));assert.ok(!archiveText.includes(Buffer.from('own-anthropic-key-123')));
  await queue;const downloadEvents=(await db.query("SELECT data FROM platform_events WHERE action='client_cli.package_generated'")).rows;
  assert.equal(downloadEvents.length,1);assert.equal(downloadEvents[0].data.keyExportAcknowledged,true);assert.ok(!JSON.stringify(downloadEvents).includes('own-anthropic-key-123'));
  await queue;const row=(await db.query('SELECT key_envelope FROM client_provider_settings WHERE user_id=$1',[clientAId])).rows[0];assert.ok(!row.key_envelope.includes('own-anthropic-key'));
  await db.exec('SET ROLE veyra_runtime');try{await assert.rejects(db.query('SELECT * FROM client_provider_settings'),/permission denied/);}finally{await db.exec('RESET ROLE');}
  await queue;await db.exec('DELETE FROM login_rate_limits');
  const chat={engagementId,messages:[{role:'user',content:'test question'}],consent:true,providerRevision:result.data.settings.revision};
  assert.equal((await call('/api/client/assistant',{method:'POST',session:clientA,data:chat})).response.status,200);
  let request=providerRequests.at(-1);assert.equal(request.url,'https://api.anthropic.com/v1/messages');assert.equal(request.providerKey,'own-anthropic-key-123');assert.equal(request.body.tools,undefined);
  result=await call(path,{method:'POST',session:clientA,data:{action:'configure',provider:'deepseek',model:'deepseek-chat',apiKey:'own-deepseek-key-123',password}});assert.equal(result.response.status,200);assert.equal((await call('/api/client/assistant',{method:'POST',session:clientA,data:chat})).response.status,409);chat.providerRevision=result.data.settings.revision;
  assert.equal((await call('/api/client/assistant',{method:'POST',session:clientA,data:chat})).response.status,200);request=providerRequests.at(-1);assert.equal(request.url,'https://api.deepseek.com/chat/completions');assert.equal(request.authorization,'Bearer own-deepseek-key-123');assert.equal(request.body.tools,undefined);
  await queue;await db.exec('DELETE FROM login_rate_limits');
  let release;providerGate=new Promise(resolve=>{release=resolve;});const before=providerRequests.length,pending=call('/api/client/assistant',{method:'POST',session:clientA,data:chat});
  try{for(let i=0;i<100 && providerRequests.length===before;i++)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(providerRequests.length,before+1);assert.equal((await call(path,{method:'POST',session:clientA,data:{action:'disconnect',password}})).response.status,200);}finally{release();providerGate=null;}
  result=await pending;assert.equal(result.response.status,409);assert.ok(!JSON.stringify(result.data).includes('Fixture response'));
  assert.equal((await call('/api/client/assistant',{method:'POST',session:clientA,data:chat})).response.status,503);
  await queue;const events=(await db.query("SELECT data FROM platform_events WHERE action LIKE '%provider%'")).rows;assert.ok(!JSON.stringify(events).includes('own-anthropic-key'));assert.ok(!JSON.stringify(events).includes('own-deepseek-key'));await db.exec('DELETE FROM login_rate_limits');
});

test('actual CLI skill routing is client-scoped, audited without prompts and cannot run tools',async()=>{
  const task='Please identify technology marker-privacy-test';const data={engagementId,task};
  assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:clientA,csrf:false,data})).response.status,403);
  assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:clientB,data})).response.status,400);
  assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:admin,data})).response.status,403);
  assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:clientA,data:{...data,task:' '.repeat(4)}})).response.status,400);
  assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:clientA,data:{...data,task:'x'.repeat(501)}})).response.status,400);
  const routed=await call('/api/client/skill-suggestions',{method:'POST',session:clientA,data});assert.equal(routed.response.status,200);
  assert.deepEqual(routed.data.suggestion,{id:'recon/tech-fingerprinting',name:'Technology Fingerprinting',category:'recon'});
  const unknown=await call('/api/client/skill-suggestions',{method:'POST',session:clientA,data:{...data,task:'qzxvww'}});assert.equal(unknown.response.status,200);assert.equal(unknown.data.suggestion,null);
  const audit=(await call(`/api/client/engagements/${engagementId}/audit`,{session:clientA})).data.events;
  const events=audit.filter(e=>e.data?.action==='skill_suggestion.viewed');assert.equal(events.length,2);assert.ok(events.some(e=>e.data.skillId==='recon/tech-fingerprinting'));assert.ok(!JSON.stringify(events).includes('marker-privacy-test'));
  await queue;await db.exec('REVOKE INSERT ON audit_events FROM veyra_runtime');
  try {assert.equal((await call('/api/client/skill-suggestions',{method:'POST',session:clientA,data})).response.status,503);}
  finally {await queue;await db.exec('GRANT INSERT ON audit_events TO veyra_runtime');}
  assert.equal((await fetch(base+'/api/run',{method:'POST'})).status,404);
});

test('manual plans are tenant-isolated, immutable, reviewed once, and never execute',async()=>{
  const payload={engagementId,intent:'Review the proposed scope',actions:'Tool: example; target: example.test; parameters: passive only'};
  assert.equal((await call('/api/client/manual-plans',{method:'POST',session:clientA,csrf:false,data:payload})).response.status,403);
  assert.equal((await call('/api/client/manual-plans',{method:'POST',session:clientB,data:payload})).response.status,400);
  assert.equal((await call('/api/client/manual-plans',{method:'POST',session:clientA,data:{...payload,actions:''}})).response.status,400);
  const submitted=await call('/api/client/manual-plans',{method:'POST',session:clientA,data:payload});assert.equal(submitted.response.status,201);
  const id=submitted.data.plan.id;assert.equal(submitted.data.plan.status,'pending');assert.deepEqual(submitted.data.plan.scope_snapshot.inScope,['example.test']);
  assert.ok((await call('/api/client/manual-plans',{session:clientA})).data.plans.some(p=>p.id===id));
  assert.equal((await call('/api/client/manual-plans',{session:clientB})).data.plans.length,0);
  assert.equal((await call('/api/staff/manual-plans',{session:clientA})).response.status,403);
  assert.equal((await call(`/api/staff/manual-plans/${id}/decision`,{method:'POST',session:clientA,data:{decision:'endorsed',reason:'No'}})).response.status,403);
  const employee=(await login('employee@example.test','employee-secure-password')).session;
  assert.equal((await call(`/api/staff/manual-plans/${id}/decision`,{method:'POST',session:employee,data:{decision:'endorsed',reason:' '}})).response.status,400);
  const decisions=await Promise.all(['endorsed','changes_requested'].map(decision=>call(`/api/staff/manual-plans/${id}/decision`,{method:'POST',session:employee,data:{decision,reason:'Human review'}})));
  assert.deepEqual(decisions.map(x=>x.response.status).sort(),[200,409]);
  const plan=(await call('/api/client/manual-plans',{session:clientA})).data.plans.find(p=>p.id===id);assert.ok(['endorsed','changes_requested'].includes(plan.status));assert.equal(plan.reason,'Human review');
  assert.ok((await call(`/api/client/engagements/${engagementId}/audit`,{session:clientA})).data.events.some(e=>e.data?.action==='manual_plan.reviewed'));
  await queue;await assert.rejects(db.query("UPDATE manual_plan_requests SET intent='rewritten' WHERE id=$1",[id]),/append-only/);
  await assert.rejects(db.query('DELETE FROM manual_plan_decisions WHERE request_id=$1',[id]),/append-only/);
  const expired='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeef';
  await db.query(`INSERT INTO manual_plan_requests (id,tenant_id,engagement_id,requested_by_user_id,intent,proposed_actions,scope_snapshot,expires_at)
    SELECT $1,$2,$3,$4,'Expired','No action',scope_snapshot,now()-interval '1 hour' FROM manual_plan_requests WHERE id=$5`,[expired,tenantA,engagementId,clientAId,id]);
  assert.equal((await call(`/api/staff/manual-plans/${expired}/decision`,{method:'POST',session:admin,data:{decision:'endorsed',reason:'Late'}})).response.status,409);
  assert.equal((await call('/api/client/manual-plans',{session:clientA})).data.plans.find(p=>p.id===expired).status,'expired');
  const drift=(await call('/api/client/manual-plans',{method:'POST',session:clientA,data:payload})).data.plan;
  await queue;await db.query("UPDATE engagements SET in_scope=ARRAY['changed.test'] WHERE id=$1",[engagementId]);
  try {
    assert.equal((await call(`/api/staff/manual-plans/${drift.id}/decision`,{method:'POST',session:admin,data:{decision:'endorsed',reason:'Scope changed'}})).response.status,409);
  } finally { await queue;await db.query("UPDATE engagements SET in_scope=ARRAY['example.test'] WHERE id=$1",[engagementId]); }
  assert.equal((await fetch(base+'/api/sessions',{method:'POST'})).status,404);
});

test('dashboards are tenant isolated and structured decisions are immutable and revocable',async()=>{
  const payload={engagementId,intent:'Review the resource',actions:[{tool:'http_request',input:{url:'https://example.test/',method:'GET'}}]};
  const before=(await call('/api/client/dashboard',{session:clientA})).data.stats;
  assert.equal(before.active_engagements,1);assert.equal(before.engagement_statuses.active,1);assert.deepEqual(before.finding_severities,{});assert.equal(before.manual_statuses.expired,1);
  assert.equal((await call('/api/staff/dashboard',{session:clientA})).response.status,403);
  assert.equal((await call('/api/client/dashboard',{session:admin})).response.status,403);
  assert.equal((await call('/api/client/structured-plans',{method:'POST',session:clientA,csrf:false,data:payload})).response.status,403);
  assert.equal((await call('/api/client/structured-plans',{method:'POST',session:clientB,data:payload})).response.status,400);
  for(const input of [{url:'https://outside.test/',method:'GET'},{url:'https://example.test/',method:'POST'}]) assert.equal((await call('/api/client/structured-plans',{method:'POST',session:clientA,data:{...payload,actions:[{tool:'http_request',input}]}})).response.status,400);
  const submitted=await call('/api/client/structured-plans',{method:'POST',session:clientA,data:payload});assert.equal(submitted.response.status,201);const id=submitted.data.plan.id;
  assert.equal((await call('/api/client/structured-plans',{session:clientB})).data.plans.length,0);
  const dashboardA=(await call('/api/client/dashboard',{session:clientA})).data.stats;assert.equal(dashboardA.pending_structured,before.pending_structured+1);assert.equal(dashboardA.structured_statuses.pending,1);
  const dashboardStaff=(await call('/api/staff/dashboard',{session:admin})).data.stats;assert.equal(dashboardStaff.engagement_statuses.active,1);assert.equal(dashboardStaff.structured_statuses.pending,1);assert.equal(dashboardStaff.lead_statuses.new,1);
  const dashboardB=(await call('/api/client/dashboard',{session:clientB})).data.stats;assert.equal(dashboardB.pending_structured,0);assert.deepEqual(dashboardB.engagement_statuses,{});assert.deepEqual(dashboardB.structured_statuses,{});
  assert.equal((await call(`/api/staff/structured-plans/${id}/decision`,{method:'POST',session:clientA,data:{decision:'approved',reason:'x'}})).response.status,403);
  const decisions=await Promise.all(['approved','denied'].map(decision=>call(`/api/staff/structured-plans/${id}/decision`,{method:'POST',session:admin,data:{decision,reason:'Reviewed'}})));
  assert.deepEqual(decisions.map(x=>x.response.status).sort(),[200,409]);
  const current=(await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===id);assert.ok(['approved','denied'].includes(current.status));
  if(current.status==='approved') {
    assert.equal((await call(`/api/staff/structured-plans/${id}/revoke`,{method:'POST',session:admin,data:{reason:'Withdrawn'}})).response.status,200);
    assert.equal((await call(`/api/staff/structured-plans/${id}/revoke`,{method:'POST',session:admin,data:{reason:'Again'}})).response.status,409);
    assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===id).status,'revoked');
  }
  await queue;await assert.rejects(db.query("UPDATE structured_plan_requests SET intent='changed' WHERE id=$1",[id]),/append-only/);
  assert.ok((await call(`/api/client/engagements/${engagementId}/audit`,{session:clientA})).data.events.some(e=>e.data?.action==='structured_plan.reviewed'));
  const next=(await call('/api/client/structured-plans',{method:'POST',session:clientA,data:payload})).data.plan;
  assert.equal((await call(`/api/staff/structured-plans/${next.id}/decision`,{method:'POST',session:admin,data:{decision:'approved',reason:'Approved for preparation'}})).response.status,200);
  assert.equal((await call(`/api/staff/structured-plans/${next.id}/revoke`,{method:'POST',session:admin,data:{reason:'Withdrawn'}})).response.status,200);
  const expired='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeed';await queue;
  await db.query(`INSERT INTO structured_plan_requests (id,tenant_id,engagement_id,requested_by_user_id,intent,action_snapshot,scope_snapshot,plan_digest,expires_at)
    SELECT $1,tenant_id,engagement_id,requested_by_user_id,intent,action_snapshot,scope_snapshot,plan_digest,now()-interval '1 hour' FROM structured_plan_requests WHERE id=$2`,[expired,id]);
  assert.equal((await call(`/api/staff/structured-plans/${expired}/decision`,{method:'POST',session:admin,data:{decision:'approved',reason:'Late'}})).response.status,409);
  assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===expired).status,'expired');
  const drift=(await call('/api/client/structured-plans',{method:'POST',session:clientA,data:payload})).data.plan;
  const formerlyApproved=(await call('/api/client/structured-plans',{method:'POST',session:clientA,data:payload})).data.plan;
  assert.equal((await call(`/api/staff/structured-plans/${formerlyApproved.id}/decision`,{method:'POST',session:admin,data:{decision:'approved',reason:'Review only'}})).response.status,200);
  const legacy='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeec';await queue;
  await db.query(`INSERT INTO structured_plan_requests (id,tenant_id,engagement_id,requested_by_user_id,intent,action_snapshot,scope_snapshot,plan_digest)
    SELECT $1,tenant_id,engagement_id,requested_by_user_id,intent,action_snapshot,scope_snapshot,plan_digest FROM structured_plan_requests WHERE id=$2`,[legacy,drift.id]);
  assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===legacy).status,'stale');
  await queue;await db.query("UPDATE engagements SET in_scope=ARRAY['changed.test'] WHERE id=$1",[engagementId]);
  try {assert.equal((await call(`/api/staff/structured-plans/${drift.id}/decision`,{method:'POST',session:admin,data:{decision:'approved',reason:'Old scope'}})).response.status,409);
    assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===drift.id).status,'stale');
  } finally {await queue;await db.query("UPDATE engagements SET in_scope=ARRAY['example.test'] WHERE id=$1",[engagementId]);}
  assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===drift.id).status,'stale');
  assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===formerlyApproved.id).status,'stale');
  assert.equal((await call(`/api/staff/structured-plans/${drift.id}/decision`,{method:'POST',session:admin,data:{decision:'approved',reason:'Restored scope'}})).response.status,409);
  const stable=(await call('/api/client/structured-plans',{method:'POST',session:clientA,data:payload})).data.plan;
  await queue;const prior=(await db.query('SELECT review_revision FROM engagements WHERE id=$1',[engagementId])).rows[0].review_revision;
  await db.query('UPDATE engagements SET finding_counter=finding_counter+1 WHERE id=$1',[engagementId]);assert.equal((await db.query('SELECT review_revision FROM engagements WHERE id=$1',[engagementId])).rows[0].review_revision,prior);
  assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===stable.id).status,'pending');
  await db.query("UPDATE tenants SET status='suspended' WHERE id=$1",[tenantA]);await db.query("UPDATE tenants SET status='active' WHERE id=$1",[tenantA]);
  assert.equal((await call('/api/client/structured-plans',{session:clientA})).data.plans.find(p=>p.id===stable.id).status,'stale');
  assert.equal((await call(`/api/staff/structured-plans/${stable.id}/decision`,{method:'POST',session:admin,data:{decision:'approved',reason:'Restored tenant'}})).response.status,409);
  assert.equal((await fetch(base+'/api/sessions',{method:'POST'})).status,404);
});

test('suspension revokes sessions permanently, even after reinstatement',async()=>{
  assert.equal((await call(`/api/staff/tenants/${tenantA}/status`,{method:'POST',session:admin,data:{status:'suspended'}})).response.status,200);
  assert.equal((await call('/api/auth/me',{session:clientA})).response.status,401);
  assert.equal((await call(`/api/staff/tenants/${tenantA}/status`,{method:'POST',session:admin,data:{status:'active'}})).response.status,200);
  assert.equal((await call('/api/auth/me',{session:clientA})).response.status,401);
  assert.equal((await login('a@example.test','changed-password-456')).response.status,200);
});

test('attempts are rate limited and no public agent route exists',async()=>{
  for(let i=0;i<5;i++) assert.equal((await login('nobody@example.test','not-a-password')).response.status,401);
  assert.equal((await login('nobody@example.test','not-a-password')).response.status,429);
  assert.equal((await fetch(base+'/api/run',{method:'POST'})).status,404);
});


test('employee access, lead conversion and additional seats are role-gated', async()=>{
  const result=await login('employee@example.test','employee-secure-password'); assert.equal(result.response.status,200); const employee=result.session;
  assert.equal((await call('/api/staff/leads',{session:employee})).response.status,200);
  assert.equal((await call(`/api/staff/engagements/${engagementId}/audit`,{session:employee})).response.status,200);
  assert.equal((await call(`/api/staff/engagements/${engagementId}/findings`,{session:employee})).response.status,200);
  assert.equal((await call('/api/staff/tenants',{method:'POST',session:employee,data:{name:'No',email:'no@example.test',initialPassword:'temporary-password-123'}})).response.status,403);
  assert.equal((await call(`/api/staff/leads/${leadId}/status`,{method:'POST',session:employee,data:{status:'scheduled'}})).response.status,200);
  assert.equal((await call('/api/staff/tenants',{method:'POST',session:admin,data:{name:'Missing key',email:'missing@example.test',initialPassword:'temporary-password-123'}})).response.status,400);
  assert.equal((await call('/api/staff/tenants',{method:'POST',session:admin,data:{name:'Duplicate key',email:'unique@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'fixture-key-b@example.test',leadId}})).response.status,409);
  assert.equal((await call('/api/staff/leads',{session:admin})).data.leads.find(l=>l.id===leadId).status,'scheduled');
  const duplicate=await call('/api/staff/tenants',{method:'POST',session:admin,data:{name:'Lead Co',email:'a@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'fixture-lead-duplicate-key',leadId}});
  assert.equal(duplicate.response.status,409);
  let leads=(await call('/api/staff/leads',{session:employee})).data.leads; assert.equal(leads.find(l=>l.id===leadId).status,'scheduled');
  const converted=await call('/api/staff/tenants',{method:'POST',session:admin,data:{name:'Lead Co',email:'lead@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'fixture-lead-unique-key',leadId}});
  assert.equal(converted.response.status,201);assert.equal(Object.hasOwn(converted.data.tenant,'initialPassword'),false);
  leads=(await call('/api/staff/leads',{session:employee})).data.leads; assert.equal(leads.find(l=>l.id===leadId).status,'converted');
  const seat=await call(`/api/staff/tenants/${tenantB}/users`,{method:'POST',session:admin,data:{email:'seat@example.test',initialPassword:'temporary-password-123',providerModel:'openrouter/free',providerKey:'fixture-seat-unique-key'}});
  assert.equal(seat.response.status,201); const secondSeat=await changeTemporary('seat@example.test');
  assert.equal((await call(`/api/client/engagements/${engagementId}`,{session:secondSeat})).response.status,404);
  assert.ok((await call('/api/staff/audit',{session:employee})).data.engagementEvents.length >= 2);
});


test('admins can manage client seats only in their specified tenant',async()=>{
  const employee=(await login('employee@example.test','employee-secure-password')).session;
  assert.equal((await call(`/api/staff/tenants/${tenantB}/users`,{session:employee})).response.status,403);
  const users=await call(`/api/staff/tenants/${tenantB}/users`,{session:admin});assert.equal(users.response.status,200);
  const id=users.data.users.find(user=>user.email==='b@example.test').id;
  assert.equal((await call(`/api/staff/tenants/${tenantA}/users/${id}/status`,{method:'POST',session:admin,data:{status:'suspended'}})).response.status,409);
  assert.equal((await call(`/api/staff/tenants/${tenantB}/users/${id}/status`,{method:'POST',session:clientB,data:{status:'suspended'}})).response.status,403);
  assert.equal((await call(`/api/staff/tenants/${tenantB}/users/${id}/status`,{method:'POST',session:admin,data:{status:'suspended'}})).response.status,200);
  assert.equal((await call('/api/auth/me',{session:clientB})).response.status,401);
  assert.equal((await login('b@example.test','changed-password-456')).response.status,401);
  assert.equal((await call(`/api/staff/tenants/${tenantB}/users/${id}/status`,{method:'POST',session:admin,data:{status:'active'}})).response.status,200);
  assert.equal((await call('/api/auth/me',{session:clientB})).response.status,401);
  const ready=await login('b@example.test','changed-password-456');assert.equal(ready.response.status,200);clientB=ready.session;
});

test('only admins can provision and suspend employees, revoking sessions',async()=>{
  const employee=(await login('employee@example.test','employee-secure-password')).session;
  assert.equal((await call('/api/staff/employees',{session:employee})).response.status,403);
  assert.equal((await call('/api/staff/employees',{method:'POST',session:employee,data:{email:'bad@example.test',initialPassword:'temporary-password-123'}})).response.status,403);
  assert.equal((await call('/api/staff/employees',{method:'POST',session:admin,csrf:false,data:{email:'newstaff@example.test',initialPassword:'temporary-password-123'}})).response.status,403);
  const result=await call('/api/staff/employees',{method:'POST',session:admin,data:{email:'newstaff@example.test',initialPassword:'temporary-password-123'}});
  assert.equal(result.response.status,201); assert.equal(Object.hasOwn(result.data.employee,'initialPassword'),false);
  const id=result.data.employee.id, temp=await login('newstaff@example.test','temporary-password-123');
  assert.equal(temp.data.mustChangePassword,true); assert.equal((await call('/api/staff/engagements',{session:temp.session})).response.status,403);
  assert.equal((await call('/api/auth/change-password',{method:'POST',session:temp.session,data:{currentPassword:'temporary-password-123',newPassword:'changed-password-456'}})).response.status,200);
  const ready=(await login('newstaff@example.test','changed-password-456')).session;
  assert.equal((await call('/api/staff/engagements',{session:ready})).response.status,200);
  assert.equal((await call(`/api/staff/employees/${id}/status`,{method:'POST',session:employee,data:{status:'suspended'}})).response.status,403);
  assert.equal((await call(`/api/staff/employees/${adminId}/status`,{method:'POST',session:admin,data:{status:'suspended'}})).response.status,409);
  assert.equal((await call(`/api/staff/employees/${id}/status`,{method:'POST',session:admin,data:{status:'suspended'}})).response.status,200);
  assert.equal((await call('/api/auth/me',{session:ready})).response.status,401);
  assert.equal((await login('newstaff@example.test','changed-password-456')).response.status,401);
  assert.equal((await call(`/api/staff/employees/${id}/status`,{method:'POST',session:admin,data:{status:'active'}})).response.status,200);
  assert.equal((await call('/api/auth/me',{session:ready})).response.status,401);
  assert.equal((await login('newstaff@example.test','changed-password-456')).response.status,200);
  assert.ok((await call('/api/staff/employees',{session:admin})).data.employees.some(person=>person.id===id));
});

test('legacy unattested scopes cannot be approved, but can be rejected',async()=>{
  const legacy='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  await queue;
  await db.query("INSERT INTO engagements (id,tenant_id,target,in_scope,out_of_scope,authorized_by,authorization_ref,created_by_user_id) VALUES ($1,$2,'legacy.test',ARRAY['legacy.test'],ARRAY[]::text[],'Owner','legacy',$3)",[legacy,tenantA,clientAId]);
  assert.equal((await call(`/api/staff/engagements/${legacy}/review`,{method:'POST',session:admin,data:{decision:'approve',reason:'Attempt'}})).response.status,409);
  assert.equal((await call(`/api/staff/engagements/${legacy}/review`,{method:'POST',session:admin,data:{decision:'reject',reason:'Missing attestation'}})).response.status,200);
});


test('reports are tenant isolated, evidence-bearing, audited, and require CSRF',async()=>{
  const liveClient=(await login('a@example.test','changed-password-456')).session;
  const fid='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  await queue;
  await db.query(`INSERT INTO findings (id,tenant_id,engagement_id,sequence_number,title,state,severity,asset,description,evidence,confidence)
    VALUES ($1,$2,$3,1,'Stored <script>','POTENTIAL','High','asset.example','Observed detail',ARRAY['evidence one','evidence two'],'medium')`,[fid,tenantA,engagementId]);
  assert.equal((await call(`/api/client/engagements/${engagementId}/report`,{method:'POST'})).response.status,401);
  assert.equal((await call(`/api/client/engagements/${engagementId}/report`,{method:'POST',session:clientB})).response.status,404);
  const employee=(await login('employee@example.test','employee-secure-password')).session;
  const emptyReport=await call('/api/staff/engagements/dddddddd-dddd-4ddd-8ddd-dddddddddddd/report',{method:'POST',session:employee});
  assert.equal(emptyReport.response.status,200);assert.equal(emptyReport.data.report.findingCount,0);assert.match(emptyReport.data.report.text,/does not establish that the target is secure/);
  assert.equal((await call(`/api/client/engagements/${engagementId}/report`,{method:'POST',session:liveClient,csrf:false})).response.status,403);
  assert.equal((await call(`/api/staff/engagements/${engagementId}/report`,{method:'POST',session:liveClient})).response.status,403);
  const result=await call(`/api/client/engagements/${engagementId}/report`,{method:'POST',session:liveClient});
  assert.equal(result.response.status,200);assert.equal(result.response.headers.get('cache-control'),'no-store');
  assert.equal(result.data.report.findingCount,1);
  for (const value of ['Stored <script>','POTENTIAL','evidence one','evidence two','not confirmed vulnerabilities','Tenant A','example.test']) assert.ok(result.data.report.text.includes(value),value);
  const staff=(await call(`/api/staff/engagements/${engagementId}/report`,{method:'POST',session:admin}));assert.equal(staff.response.status,200);assert.match(staff.data.report.text,/evidence one/);
  const audit=(await call(`/api/client/engagements/${engagementId}/audit`,{session:liveClient})).data.events;
  assert.equal(audit.filter(item=>item.data?.action==='report.generated').length,2);
  assert.ok(audit.filter(item=>item.data?.action==='report.generated').every(item=>!JSON.stringify(item).includes('evidence one')));
  assert.ok((await call('/api/staff/audit',{session:admin})).data.events.some(event=>event.action==='report.generated'));
  await queue;
  await db.query("UPDATE findings SET evidence=ARRAY[repeat('x', 4200000)] WHERE id=$1",[fid]);
  assert.equal((await call(`/api/client/engagements/${engagementId}/report`,{method:'POST',session:liveClient})).response.status,409);
  assert.equal((await call(`/api/client/engagements/${engagementId}/audit`,{session:liveClient})).data.events.filter(item=>item.data?.action==='report.generated').length,2);
  await queue;
  await db.query("UPDATE findings SET evidence=ARRAY['evidence one'] WHERE id=$1",[fid]);
  await db.query(`INSERT INTO findings (id,tenant_id,engagement_id,sequence_number,title,severity,asset,description,evidence,confidence)
    SELECT md5('reporttest'||n)::uuid,$1,$2,n,'Finding','Low','asset','description',ARRAY['proof'],'low' FROM generate_series(2,1001) n`,[tenantA,engagementId]);
  assert.equal((await call(`/api/client/engagements/${engagementId}/report`,{method:'POST',session:liveClient})).response.status,409);
  const counts=(await call('/api/client/dashboard',{session:liveClient})).data.stats;assert.equal(counts.findings,1001);assert.equal(counts.finding_severities.Low,1000);assert.equal(counts.finding_severities.High,1);
  assert.deepEqual((await call('/api/client/dashboard',{session:clientB})).data.stats.finding_severities,{});
  assert.equal((await call('/api/staff/dashboard',{session:admin})).data.stats.finding_severities.Low,1000);
});

test('expired sessions and unsafe operations roles fail closed',async()=>{
  await queue;
  await db.query("UPDATE web_sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1",[adminId]);
  assert.equal((await call('/api/auth/me',{session:admin})).response.status,401);
  await assert.rejects(createOperationsStore(pool('veyra_runtime')).transaction(async()=>{}),/operations database role is unsafe/);
});
