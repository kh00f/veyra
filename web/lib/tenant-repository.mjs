// Internal-only repository. `principal` MUST come from authenticated server-side
// identity; this module is not an authentication mechanism or an HTTP endpoint.
// Every operation runs in a transaction with a transaction-local tenant context.
import { randomUUID } from 'node:crypto';
import { buildReport } from './report.mjs';
import { dashboardBreakdowns } from './dashboard.mjs';
import { suggestSkill } from './skill-suggestions.mjs';
import { prepareStructuredPlan, structuredStatus, structuredJoins } from './structured-plans.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = { DISCOVERED: ['POTENTIAL'], POTENTIAL: ['VALIDATING','DISCOVERED'], VALIDATING: ['VALIDATED','POTENTIAL'], VALIDATED: ['REPORTED','VALIDATING'], REPORTED: [] };
const SEVERITIES = new Set(['None','Low','Medium','High','Critical']);
const CONFIDENCES = new Set(['low','medium','high']);
const AUDIT_KINDS = new Set(['tool_call','scope_decision','agent_step','engagement','error']);

function id(value, name = 'id') { if (typeof value !== 'string' || !UUID.test(value)) throw new Error(`invalid ${name}`); return value.toLowerCase(); }
function text(value, name, max = 500) { if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Error(`${name} is required (maximum ${max} characters)`); return value.trim(); }
function optionalText(value, name, max = 500) { return value == null || value === '' ? null : text(value, name, max); }
function textArray(value, name, { required = false, maxItems = 100, maxLength = 2000 } = {}) {
  if (!Array.isArray(value) || value.length > maxItems || (required && !value.length)) throw new Error(`invalid ${name}`);
  return value.map(item => text(item, name, maxLength));
}
function engagement(row) { if (!row) return null; return { id: row.id, tenantId: row.tenant_id, target: row.target, inScope: row.in_scope, outOfScope: row.out_of_scope, authorizedBy: row.authorized_by, authorizationRef: row.authorization_ref, attestation: row.authorization_attestation, status: row.status, createdByUserId: row.created_by_user_id, createdAt: row.created_at }; }
function finding(row, history = []) { if (!row) return null; return { id: row.id, displayId: `VY-${String(row.sequence_number).padStart(3, '0')}`, engagementId: row.engagement_id, tenantId: row.tenant_id, title: row.title, state: row.state, severity: row.severity, cvss: row.cvss, asset: row.asset, endpoint: row.endpoint, description: row.description, evidence: row.evidence, confidence: row.confidence, discoveredAt: row.discovered_at, updatedAt: row.updated_at, history }; }

export function createTenantRepository(pool, principal) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('database pool required');
  const tenantId = id(principal?.tenantId, 'tenant id');
  const userId = id(principal?.userId, 'user id');
  // The principal is immutable once the repository is constructed.
  async function transaction(work, {snapshot = false} = {}) {
    const client = await pool.connect(); let begun = false; let discard;
    try {
      await client.query('BEGIN'); begun = true;
      if (snapshot) await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      // Fail closed if a deployment accidentally uses an owner, superuser,
      // BYPASSRLS role, or has not installed all the forced-RLS policies.
      const safety = await client.query(`SELECT r.rolsuper, r.rolbypassrls,
        EXISTS (SELECT 1 FROM pg_roles elevated WHERE (elevated.rolsuper OR elevated.rolbypassrls)
          AND pg_has_role(current_user, elevated.rolname, 'MEMBER')) AS elevated_member,
        COUNT(c.oid)::int AS table_count,
        COALESCE(bool_and(c.relrowsecurity AND c.relforcerowsecurity), false) AS rls_enforced,
        COALESCE(bool_or(pg_has_role(current_user, pg_get_userbyid(c.relowner), 'MEMBER')), true) AS owns_tables
        FROM pg_roles r LEFT JOIN pg_namespace n ON n.nspname = 'public'
        LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = ANY($1::text[]) AND c.relkind = 'r'
        WHERE r.rolname = current_user GROUP BY r.rolsuper, r.rolbypassrls`,
        [['tenants','users','engagements','findings','finding_history','audit_events','agent_sessions','plan_approvals','manual_plan_requests','manual_plan_decisions','structured_plan_requests','structured_plan_decisions','structured_plan_revocations']]);
      const role = safety.rows[0];
      if (!role || role.rolsuper || role.rolbypassrls || role.elevated_member || role.owns_tables || role.table_count !== 13 || !role.rls_enforced) throw new Error('database role or row security is unsafe');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const access = await client.query("SELECT u.id FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = $1 AND u.tenant_id = $2 AND u.role = 'client' AND u.status = 'active' AND t.status = 'active'", [userId, tenantId]);
      if (!access.rows.length) throw new Error('account unavailable');
      const result = await work(client);
      await client.query('COMMIT'); begun = false;
      return result;
    } catch (error) {
      if (begun) { try { await client.query('ROLLBACK'); } catch { discard = new Error('database rollback failed'); } }
      else discard = new Error('database transaction failed');
      throw error;
    } finally { client.release(discard); }
  }
  async function appendAudit(client, engagementId, event) {
    if (!AUDIT_KINDS.has(event.kind)) throw new Error('invalid audit kind');
    await client.query('INSERT INTO audit_events (id, tenant_id, engagement_id, kind, tool, input, allowed, reason, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [randomUUID(), tenantId, engagementId, event.kind, event.tool ?? null, event.input == null ? null : JSON.stringify(event.input), event.allowed ?? null, event.reason ?? null, event.data == null ? null : JSON.stringify(event.data)]);
  }
  async function histories(client, ids) {
    if (!ids.length) return new Map();
    const rows = await client.query('SELECT finding_id, state, at, reason FROM finding_history WHERE tenant_id = $1 AND finding_id = ANY($2::uuid[]) ORDER BY at, id', [tenantId, ids]);
    const map = new Map();
    for (const row of rows.rows) { if (!map.has(row.finding_id)) map.set(row.finding_id, []); map.get(row.finding_id).push({ state: row.state, at: row.at, reason: row.reason }); }
    return map;
  }
  return Object.freeze({
    async createEngagement(input) {
      if (input?.attestation !== true) throw new Error('authorization attestation is required');
      const data = { target: text(input?.target, 'target'), inScope: textArray(input?.inScope, 'inScope', {required:true, maxLength:500}), outOfScope: textArray(input?.outOfScope ?? [], 'outOfScope', {maxLength:500}), authorizedBy: text(input?.authorizedBy, 'authorizedBy'), authorizationRef: text(input?.authorizationRef, 'authorizationRef') };
      return transaction(async client => {
        const result = await client.query('INSERT INTO engagements (id, tenant_id, target, in_scope, out_of_scope, authorized_by, authorization_ref, created_by_user_id, authorization_attestation) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING *', [randomUUID(), tenantId, data.target, data.inScope, data.outOfScope, data.authorizedBy, data.authorizationRef, userId]);
        await appendAudit(client, result.rows[0].id, { kind:'engagement', data:{ action:'create', target:data.target, authorizedBy:data.authorizedBy, ref:data.authorizationRef, attestation:true, status:'pending_review', actor:userId } });
        return engagement(result.rows[0]);
      });
    },
    async loadEngagement(engagementId) {
      const eid = id(engagementId, 'engagement id');
      return transaction(async client => engagement((await client.query('SELECT * FROM engagements WHERE tenant_id = $1 AND id = $2', [tenantId, eid])).rows[0]));
    },
    async listEngagements() {
      return transaction(async client => (await client.query('SELECT * FROM engagements WHERE tenant_id = $1 ORDER BY created_at DESC, id LIMIT 500', [tenantId])).rows.map(engagement));
    },
    async dashboard() {
      return transaction(async client => (await client.query(`SELECT
        (SELECT count(*)::int FROM engagements WHERE tenant_id=$1) AS engagements,
        (SELECT count(*)::int FROM engagements WHERE tenant_id=$1 AND status='active') AS active_engagements,
        (SELECT count(*)::int FROM engagements WHERE tenant_id=$1 AND status='pending_review') AS pending_scopes,
        (SELECT count(*)::int FROM findings WHERE tenant_id=$1) AS findings,
        (SELECT count(*)::int FROM manual_plan_requests p LEFT JOIN manual_plan_decisions d ON d.request_id=p.id WHERE p.tenant_id=$1 AND d.id IS NULL AND p.expires_at>now()) AS pending_manual,
        (SELECT count(*)::int FROM (SELECT ${structuredStatus} AS status ${structuredJoins} WHERE p.tenant_id=$1) q WHERE status='pending') AS pending_structured, ${dashboardBreakdowns(true)}`,[tenantId])).rows[0],{snapshot:true});
    },
    async listStructuredPlans() {
      return transaction(async client => (await client.query(`SELECT p.id,p.engagement_id,p.requested_by_user_id,p.intent,p.snapshot_version,p.action_snapshot,p.scope_snapshot,p.plan_digest,p.created_at,p.expires_at,${structuredStatus} AS status,d.reason,d.reviewer_user_id,d.created_at AS decided_at,r.reason AS revocation_reason,r.reviewer_user_id AS revoked_by,r.created_at AS revoked_at ${structuredJoins} WHERE p.tenant_id=$1 ORDER BY p.created_at DESC,p.id LIMIT 200`,[tenantId])).rows);
    },
    async createStructuredPlan(input) {
      const eid=id(input?.engagementId,'engagement id'), intent=text(input?.intent,'intent',500), planId=randomUUID();
      return transaction(async client => {
        const tenant=(await client.query("SELECT review_revision FROM tenants WHERE id=$1 AND status='active'",[tenantId])).rows[0];
        const e=(await client.query("SELECT * FROM engagements WHERE tenant_id=$1 AND id=$2 AND status='active' AND authorization_attestation=true FOR SHARE",[tenantId,eid])).rows[0];
        if(!e || !tenant) throw new Error('active engagement is required');
        const eng=engagement(e), review=prepareStructuredPlan({tenantId,engagement:eng,planId,intent,actions:input?.actions});
        if(!review.eligible) throw new Error(`invalid plan: ${review.reason}`);
        const scope={target:e.target,inScope:e.in_scope,outOfScope:e.out_of_scope,authorizedBy:e.authorized_by,authorizationRef:e.authorization_ref,attestation:e.authorization_attestation};
        const actions=review.plan.actions.map(a=>({tool:a.tool,input:a.input}));
        const row=(await client.query(`INSERT INTO structured_plan_requests (id,tenant_id,engagement_id,requested_by_user_id,intent,action_snapshot,scope_snapshot,plan_digest,engagement_revision,tenant_revision) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[planId,tenantId,eid,userId,review.plan.intent,JSON.stringify(actions),JSON.stringify(scope),review.planDigest,e.review_revision,tenant.review_revision])).rows[0];
        await appendAudit(client,eid,{kind:'engagement',data:{action:'structured_plan.submitted',id:planId,actor:userId}});
        return {...row,status:'pending'};
      });
    },
    async recordAssistantEvent(engagementId, requestId, outcome, model, provider='openrouter') {
      const eid=id(engagementId,'engagement id'),rid=id(requestId,'request id');
      if (!['openrouter','anthropic','deepseek'].includes(provider) || !['requested','completed','failed'].includes(outcome) || typeof model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(model)) throw new Error('invalid assistant event');
      return transaction(async client => {
        const eng=(await client.query("SELECT id FROM engagements WHERE tenant_id=$1 AND id=$2 AND status='active' AND authorization_attestation=true FOR SHARE",[tenantId,eid])).rows[0];
        if (!eng) throw new Error('active engagement is required');
        // Do not persist prompts, responses or credentials to the audit trail.
        await appendAudit(client,eid,{kind:'agent_step',data:{action:`assistant.${outcome}`,actor:userId,requestId:rid,provider,model}});
      });
    },
    async previewSkillSuggestion(input) {
      const eid=id(input?.engagementId,'engagement id'), task=text(input?.task,'task',500);
      return transaction(async client => {
        const engagement=(await client.query("SELECT id FROM engagements WHERE tenant_id=$1 AND id=$2 AND status='active' AND authorization_attestation=true FOR SHARE",[tenantId,eid])).rows[0];
        if(!engagement) throw new Error('active engagement is required');
        const suggestion=await suggestSkill(task);
        // The free-text task is intentionally not persisted in audit records.
        await appendAudit(client,eid,{kind:'engagement',data:{action:'skill_suggestion.viewed',actor:userId,skillId:suggestion?.id ?? null}});
        return suggestion;
      });
    },
    async listManualPlans() {
      return transaction(async client => (await client.query(`SELECT p.id,p.engagement_id,p.intent,p.proposed_actions,p.scope_snapshot,p.created_at,p.expires_at,
        CASE WHEN d.id IS NOT NULL THEN d.decision WHEN p.expires_at<=now() THEN 'expired' ELSE 'pending' END AS status,
        d.reason,d.created_at AS decided_at FROM manual_plan_requests p LEFT JOIN manual_plan_decisions d ON d.tenant_id=p.tenant_id AND d.request_id=p.id
        WHERE p.tenant_id=$1 ORDER BY p.created_at DESC,p.id LIMIT 200`,[tenantId])).rows);
    },
    async createManualPlan(input) {
      const eid=id(input?.engagementId,'engagement id'), intent=text(input?.intent,'intent',500), actions=text(input?.actions,'proposed actions',6000);
      return transaction(async client => {
        const eng=(await client.query("SELECT target,in_scope,out_of_scope,authorized_by,authorization_ref,authorization_attestation FROM engagements WHERE tenant_id=$1 AND id=$2 AND status='active' AND authorization_attestation=true FOR SHARE",[tenantId,eid])).rows[0];
        if(!eng) throw new Error('active engagement is required');
        const snapshot={target:eng.target,inScope:eng.in_scope,outOfScope:eng.out_of_scope,authorizedBy:eng.authorized_by,authorizationRef:eng.authorization_ref,attestation:eng.authorization_attestation};
        const row=(await client.query('INSERT INTO manual_plan_requests (id,tenant_id,engagement_id,requested_by_user_id,intent,proposed_actions,scope_snapshot) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,engagement_id,intent,proposed_actions,scope_snapshot,created_at,expires_at',[randomUUID(),tenantId,eid,userId,intent,actions,JSON.stringify(snapshot)])).rows[0];
        await appendAudit(client,eid,{kind:'engagement',data:{action:'manual_plan.submitted',id:row.id,actor:userId}});
        return {...row,status:'pending'};
      });
    },
    // Internal groundwork only, not exposed as a manual or agent endpoint.
    async createFinding(engagementId, input) {
      const eid = id(engagementId, 'engagement id');
      const data = { title:text(input?.title,'title'), severity:input?.severity, asset:text(input?.asset,'asset'), endpoint:optionalText(input?.endpoint,'endpoint',2000), description:text(input?.description,'description',10000), evidence:textArray(input?.evidence,'evidence',{required:true,maxLength:10000}), confidence:input?.confidence, cvss:optionalText(input?.cvss,'cvss') };
      if (!SEVERITIES.has(data.severity) || !CONFIDENCES.has(data.confidence)) throw new Error('invalid severity or confidence');
      return transaction(async client => {
        const counter = await client.query("UPDATE engagements SET finding_counter = finding_counter + 1 WHERE tenant_id = $1 AND id = $2 AND status = 'active' RETURNING finding_counter", [tenantId, eid]);
        if (!counter.rows.length) throw new Error('engagement unavailable or not active');
        const result = await client.query('INSERT INTO findings (id, tenant_id, engagement_id, sequence_number, title, severity, cvss, asset, endpoint, description, evidence, confidence) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *', [randomUUID(), tenantId, eid, counter.rows[0].finding_counter, data.title, data.severity, data.cvss, data.asset, data.endpoint, data.description, data.evidence, data.confidence]);
        const row = result.rows[0];
        const history = await client.query('INSERT INTO finding_history (id,tenant_id,finding_id,state) VALUES ($1,$2,$3,$4) RETURNING state,at,reason', [randomUUID(),tenantId,row.id,'DISCOVERED']);
        await appendAudit(client,eid,{kind:'engagement',data:{action:'finding.create',id:row.id,title:row.title,severity:row.severity,actor:userId}});
        return finding(row,history.rows);
      });
    },
    async listFindings(engagementId) {
      const eid = id(engagementId, 'engagement id');
      return transaction(async client => {
        const rows = (await client.query('SELECT * FROM findings WHERE tenant_id = $1 AND engagement_id = $2 ORDER BY sequence_number LIMIT 1000', [tenantId,eid])).rows;
        const history = await histories(client, rows.map(row => row.id));
        return rows.map(row => finding(row, history.get(row.id) ?? []));
      });
    },
    async getFinding(engagementId, findingId) {
      const eid = id(engagementId,'engagement id'), fid = id(findingId,'finding id');
      return transaction(async client => {
        const row = (await client.query('SELECT * FROM findings WHERE tenant_id = $1 AND engagement_id = $2 AND id = $3', [tenantId,eid,fid])).rows[0];
        if (!row) return null;
        const history = await histories(client,[fid]); return finding(row, history.get(fid) ?? []);
      });
    },
    async transition(engagementId, findingId, to, reason) {
      const eid = id(engagementId,'engagement id'), fid = id(findingId,'finding id'), why = optionalText(reason,'reason',2000);
      if (!Object.hasOwn(STATES,to)) throw new Error('invalid finding state');
      return transaction(async client => {
        const row = (await client.query('SELECT * FROM findings WHERE tenant_id = $1 AND engagement_id = $2 AND id = $3 FOR UPDATE', [tenantId,eid,fid])).rows[0];
        if (!row) throw new Error('finding not found');
        if (!STATES[row.state].includes(to)) throw new Error(`illegal transition ${row.state} → ${to}`);
        const updated = (await client.query('UPDATE findings SET state = $1, updated_at = now() WHERE tenant_id = $2 AND engagement_id = $3 AND id = $4 RETURNING *', [to,tenantId,eid,fid])).rows[0];
        await client.query('INSERT INTO finding_history (id, tenant_id, finding_id, state, reason) VALUES ($1,$2,$3,$4,$5)', [randomUUID(),tenantId,fid,to,why]);
        await appendAudit(client,eid,{kind:'engagement',data:{action:'finding.transition',id:fid,to,reason:why,actor:userId}});
        const history = await histories(client,[fid]); return finding(updated,history.get(fid) ?? []);
      });
    },
    async generateReport(engagementId) {
      const eid = id(engagementId, 'engagement id');
      return transaction(async client => {
        const report = await buildReport(client, tenantId, eid);
        if (!report) return null;
        await appendAudit(client,eid,{kind:'engagement',data:{action:'report.generated',actor:userId,findingCount:report.findingCount,generatedAt:report.generatedAt,format:'text'}});
        return report;
      }, {snapshot:true});
    },
    async listAudit(engagementId, limit = 100) {
      const eid = id(engagementId,'engagement id');
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('invalid audit limit');
      return transaction(async client => (await client.query('SELECT id, engagement_id, kind, tool, input, allowed, reason, data, ts FROM audit_events WHERE tenant_id = $1 AND engagement_id = $2 ORDER BY ts DESC, id DESC LIMIT $3', [tenantId,eid,limit])).rows);
    },
  });
}
