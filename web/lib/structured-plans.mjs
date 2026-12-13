// Review-preparation records only. No caller may use these decisions to dispatch
// a tool or authorize execution; no execution boundary or worker exists.
import { prepareReviewPlan } from './execution-policy.mjs';
const profiles=Object.freeze({http_request:Object.freeze({safe:true,scopeRequired:true,targetField:'url',parameters:Object.freeze({url:'string',method:'string'})})});
export function prepareStructuredPlan({tenantId,engagement,planId,intent,actions}) {
  if (!Array.isArray(actions) || actions.length !== 1) return {eligible:false,reason:'Exactly one proposed action is supported.'};
  const a=actions[0];
  if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).sort().join(',') !== 'input,tool' || a.tool !== 'http_request' || !a.input || typeof a.input !== 'object' || Array.isArray(a.input) || Object.keys(a.input).sort().join(',') !== 'method,url' || !['GET','HEAD'].includes(a.input.method)) return {eligible:false,reason:'Only one HTTP GET or HEAD without headers or body is supported.'};
  // planId is a review correlation ID, not an agent session.
  return prepareReviewPlan({tenantId,engagement,sessionId:planId,intent,actions,profiles});
}
// Aliases p,d,r,e,t are required. A stale scope never appears as approved.
export const structuredStatus = `CASE WHEN r.id IS NOT NULL THEN 'revoked' WHEN d.decision='denied' THEN 'denied' WHEN p.expires_at<=now() THEN 'expired' WHEN t.status<>'active' OR e.status<>'active' OR NOT e.authorization_attestation OR p.engagement_revision IS NULL OR p.tenant_revision IS NULL OR p.engagement_revision<>e.review_revision OR p.tenant_revision<>t.review_revision OR p.scope_snapshot<>jsonb_build_object('target',e.target,'inScope',e.in_scope,'outOfScope',e.out_of_scope,'authorizedBy',e.authorized_by,'authorizationRef',e.authorization_ref,'attestation',e.authorization_attestation) THEN 'stale' WHEN d.decision='approved' THEN 'approved' ELSE 'pending' END`;
export const structuredJoins = `FROM structured_plan_requests p JOIN engagements e ON e.tenant_id=p.tenant_id AND e.id=p.engagement_id JOIN tenants t ON t.id=p.tenant_id LEFT JOIN structured_plan_decisions d ON d.tenant_id=p.tenant_id AND d.request_id=p.id LEFT JOIN structured_plan_revocations r ON r.tenant_id=p.tenant_id AND r.request_id=p.id`;
