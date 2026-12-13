import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createTenantRepository } from '../lib/tenant-repository.mjs';

// Embedded PostgreSQL engine with a separate NOBYPASSRLS runtime role. These
// tests exercise the real schema and RLS policies, not a query mock.
const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TENANT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';
let db, a, b, engA, engB, issue;
const engagementInput = {target:'example.test',inScope:['example.test'],outOfScope:['private.example.test'],authorizedBy:'Owner',authorizationRef:'signed-contract',attestation:true};
const findingInput = {title:'Exposed configuration',severity:'High',asset:'example.test',description:'Observed an exposed configuration.',evidence:['HTTP 200: configuration'],confidence:'high'};
before(async () => {
  db = await PGlite.create();
  await db.exec(await readFile(new URL('../db/001_leads.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../db/002_tenant_foundation.sql', import.meta.url),'utf8'));
  await db.exec('CREATE ROLE veyra_runtime NOINHERIT NOBYPASSRLS; CREATE ROLE veyra_ops_runtime NOINHERIT BYPASSRLS');
  await db.exec(await readFile(new URL('../db/003_runtime_grants.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../db/006_engagement_attestation.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../db/008_manual_plan_reviews.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../db/009_structured_plan_reviews.sql', import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../db/011_review_revisions.sql', import.meta.url),'utf8'));
  await db.query("INSERT INTO tenants (id,name,status) VALUES ($1,'A','active'),($2,'B','active'),($3,'C','suspended')", [TENANT_A,TENANT_B,TENANT_C]);
  await db.query("INSERT INTO users (id,tenant_id,email,role) VALUES ($1,$2,'a@example.test','client'),($3,$4,'b@example.test','client'),($5,$6,'c@example.test','client')", [USER_A,TENANT_A,USER_B,TENANT_B,USER_C,TENANT_C]);
  await db.exec('SET ROLE veyra_runtime');
  const pool = { async connect() { return { query:(sql,values)=>db.query(sql,values), release() {} }; } };
  a = createTenantRepository(pool,{tenantId:TENANT_A,userId:USER_A});
  b = createTenantRepository(pool,{tenantId:TENANT_B,userId:USER_B});
  const suspended = createTenantRepository(pool,{tenantId:TENANT_C,userId:USER_C});
  await assert.rejects(suspended.listEngagements(), /account unavailable/);
});
after(async () => { await db?.close(); });

test('all new engagements require staff review and are tenant scoped', async () => {
  engA = await a.createEngagement(engagementInput);
  engB = await b.createEngagement({...engagementInput,target:'other.test',inScope:['other.test']});
  assert.equal(engA.status,'pending_review'); assert.equal(engB.status,'pending_review');
  assert.deepEqual((await a.listEngagements()).map(x=>x.id),[engA.id]);
  assert.deepEqual((await b.listEngagements()).map(x=>x.id),[engB.id]);
  assert.equal(await a.loadEngagement(engB.id),null);
  assert.equal(await b.loadEngagement(engA.id),null);
  await assert.rejects(a.createEngagement({...engagementInput,attestation:false}), /attestation/);
  await assert.rejects(a.createEngagement({...engagementInput,authorizedBy:' '}), /authorizedBy/);
  await assert.rejects(a.createEngagement({...engagementInput,inScope:[]}), /inScope/);
});

test('evidence is required and findings, histories and audit stay tenant scoped', async () => {
  await assert.rejects(a.createFinding(engA.id,{...findingInput,evidence:[]}), /evidence/);
  await assert.rejects(a.createFinding(engA.id,{...findingInput,evidence:['   ']}), /evidence/);
  await assert.rejects(a.createFinding(engA.id,findingInput), /engagement unavailable or not active/);
  await assert.rejects(b.createFinding(engA.id,findingInput), /engagement unavailable or not active/);
  // No staff approval API exists yet; a privileged fixture simulates review.
  await db.exec('RESET ROLE');
  try { await db.query("UPDATE engagements SET status = 'active' WHERE id = $1",[engA.id]); }
  finally { await db.exec('SET ROLE veyra_runtime'); }
  issue = await a.createFinding(engA.id,findingInput);
  assert.equal(issue.displayId,'VY-001'); assert.deepEqual(issue.evidence,findingInput.evidence);
  assert.equal(issue.state,'DISCOVERED'); assert.equal(issue.history.length,1);
  assert.deepEqual(await b.listFindings(engA.id),[]);
  assert.equal(await b.getFinding(engA.id,issue.id),null);
  assert.deepEqual(await b.listAudit(engA.id),[]);
  assert.equal((await a.listAudit(engA.id)).length,2);
});

test('state transitions follow CLI lifecycle and append history and audit', async () => {
  await assert.rejects(a.transition(engA.id,issue.id,'VALIDATED'), /illegal transition/);
  const updated = await a.transition(engA.id,issue.id,'POTENTIAL','Initial triage');
  assert.equal(updated.state,'POTENTIAL'); assert.equal(updated.history.length,2);
  assert.equal((await a.listAudit(engA.id)).length,3);
  await assert.rejects(b.transition(engA.id,issue.id,'VALIDATING'), /finding not found/);
});

test('RLS fails closed without transaction context and resets after use', async () => {
  const setting = await db.query("SELECT current_setting('app.tenant_id', true) AS tenant");
  assert.ok(!setting.rows[0].tenant);
  assert.equal((await db.query('SELECT * FROM engagements')).rows.length,0);
  assert.equal((await db.query('SELECT * FROM findings')).rows.length,0);
  assert.equal((await db.query('SELECT * FROM audit_events')).rows.length,0);
});

test('database denies unauthorized updates, invalid evidence and cross-tenant inserts', async () => {
  await db.query('BEGIN');
  try {
    await db.query("SELECT set_config('app.tenant_id', $1, true)",[TENANT_B]);
    assert.equal((await db.query('SELECT * FROM engagements WHERE id = $1',[engA.id])).rows.length,0);
    assert.equal((await db.query('SELECT * FROM findings WHERE id = $1',[issue.id])).rows.length,0);
    await assert.rejects(db.query("UPDATE engagements SET status = 'active' WHERE id = $1",[engB.id]), /permission denied/);
  } finally { await db.query('ROLLBACK'); }
  await db.query('BEGIN');
  try {
    await db.query("SELECT set_config('app.tenant_id', $1, true)",[TENANT_A]);
    await assert.rejects(db.query("UPDATE findings SET evidence = ARRAY['rewritten'] WHERE id = $1",[issue.id]), /permission denied/);
  } finally { await db.query('ROLLBACK'); }
  await db.query('BEGIN');
  try {
    await db.query("SELECT set_config('app.tenant_id', $1, true)",[TENANT_B]);
    await assert.rejects(db.query('INSERT INTO audit_events (id,tenant_id,engagement_id,kind) VALUES ($1,$2,$3,$4)', ['44444444-4444-4444-8444-444444444444',TENANT_A,engA.id,'error']), /row-level security/);
  } finally { await db.query('ROLLBACK'); }
});

test('repository rejects missing identities and mismatched users', async () => {
  assert.throws(()=>createTenantRepository({connect(){}},{tenantId:'',userId:USER_A}), /tenant id/);
  const pool = { async connect() { return {query:(sql,values)=>db.query(sql,values),release(){}}; } };
  const impersonating = createTenantRepository(pool,{tenantId:TENANT_A,userId:USER_B});
  await assert.rejects(impersonating.listEngagements(), /account unavailable/);
});

test('database itself rejects empty evidence and cross-tenant relationships', async () => {
  for (const evidence of [[], ['  ']]) {
    await db.query('BEGIN');
    try {
      await db.query("SELECT set_config('app.tenant_id',$1,true)",[TENANT_A]);
      await assert.rejects(db.query('INSERT INTO findings (id,tenant_id,engagement_id,sequence_number,title,severity,asset,description,evidence,confidence) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', ['55555555-5555-4555-8555-555555555555',TENANT_A,engA.id,99,'Test','Low','example.test','Description',evidence,'high']), /check constraint/);
    } finally { await db.query('ROLLBACK'); }
  }
  await db.query('BEGIN');
  try {
    await db.query("SELECT set_config('app.tenant_id',$1,true)",[TENANT_B]);
    await assert.rejects(db.query('INSERT INTO audit_events (id,tenant_id,engagement_id,kind) VALUES ($1,$2,$3,$4)', ['66666666-6666-4666-8666-666666666666',TENANT_B,engA.id,'error']), /foreign key constraint/);
  } finally { await db.query('ROLLBACK'); }
});

test('append-only event triggers reject changes and privileged connections are refused', async () => {
  await db.exec('RESET ROLE');
  try {
    await assert.rejects(db.query("UPDATE audit_events SET reason = 'tampered' WHERE engagement_id = $1",[engA.id]), /append-only/);
    await assert.rejects(db.query('DELETE FROM finding_history WHERE finding_id = $1',[issue.id]), /append-only/);
    const pool = { async connect() { return {query:(sql,values)=>db.query(sql,values),release(){}}; } };
    const unsafe = createTenantRepository(pool,{tenantId:TENANT_A,userId:USER_A});
    await assert.rejects(unsafe.listEngagements(), /database role or row security is unsafe/);
  } finally { await db.exec('SET ROLE veyra_runtime'); }
});


test('runtime may submit leads but cannot read or modify the lead queue', async () => {
  await db.query("INSERT INTO leads (id, company_name, contact_name, contact_email, target_description, authorization_attestation, demo_preference) VALUES ($1,$2,$3,$4,$5,true,$6)", ['77777777-7777-4777-8777-777777777777','Example','Person','person@example.test','example.test','either']);
  await assert.rejects(db.query('SELECT * FROM leads'), /permission denied/);
  await assert.rejects(db.query("UPDATE leads SET status = 'converted'"), /permission denied/);
});
