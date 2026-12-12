// OFFLINE LAB ONLY. This module cannot dispatch tools, persist an approval or
// audit, contact a target, or enable a worker. Inputs (including reviewer and
// approval state) are caller-controlled test fixtures, NOT trusted identities.
// A passing simulation is never an authorization or an execution capability.
import { prepareReviewPlan, compareReviewedPlan } from './execution-policy.mjs';

// Candidate subset of the existing CLI http_request tool, NOT an adapter:
// only an exact URL and explicit GET/HEAD. No headers, bodies, or options.
// The CLI implementation itself is not safe to expose to web execution yet.
const profiles = Object.freeze({ http_request: Object.freeze({
  safe:true, scopeRequired:true, targetField:'url',
  parameters:Object.freeze({url:'string',method:'string'}),
}) });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const sameId = (a,b) => typeof a === 'string' && typeof b === 'string' && UUID.test(a) && UUID.test(b) && a.toLowerCase() === b.toLowerCase();

function candidate(action) {
  return record(action) && Object.keys(action).sort().join(',') === 'input,tool' && action.tool === 'http_request' &&
    record(action.input) && Object.keys(action.input).sort().join(',') === 'method,url' &&
    typeof action.input.url === 'string' && ['GET','HEAD'].includes(action.input.method);
}
function labRequest(request) {
  if (!record(request) || !Array.isArray(request.actions) || !request.actions.length || request.actions.length > 20 || !Array.from(request.actions).every(candidate)) return null;
  return {tenantId:request.tenantId,sessionId:request.sessionId,engagement:request.engagement,intent:request.intent,actions:request.actions,profiles};
}

/** Build a review-only candidate snapshot. Even an eligible plan cannot run. */
export function prepareCandidatePlan(request) {
  const current = labRequest(request);
  return current ? prepareReviewPlan(current) : {eligible:false,reason:'Unsupported candidate tool or input.'};
}

/**
 * Simulate a single exact invocation against fictional approval and audit state.
 * This does not call an injected tool or audit writer, mutate state, consume an
 * action, serialize concurrent requests, or verify identities. The caller must
 * NOT use its result in an actual dispatcher. Passing only means these fixture
 * checks passed; it never means a person approved or that a network call is safe.
 */
export function simulateCandidateInvocation({reviewedPlan,reviewedDigest,current,approval,invocation,actionIndex,usedActionIndexes,now,auditWouldSucceed} = {}) {
  const deny = reason => ({result:'would_reject',reason,executionEnabled:false});
  const normalized = labRequest(current);
  if (!normalized) return deny('Invalid candidate plan.');
  if (!record(approval) || approval.status !== 'approved' || !record(approval.reviewer) ||
      !['admin','employee'].includes(approval.reviewer.role) || approval.reviewer.status !== 'active' ||
      typeof approval.reviewer.id !== 'string' || !UUID.test(approval.reviewer.id) || typeof approval.requesterId !== 'string' || !UUID.test(approval.requesterId) ||
      sameId(approval.reviewer.id,approval.requesterId) || approval.tenantStatus !== 'active' ||
      !sameId(approval.tenantId,current.tenantId) || !sameId(approval.engagementId,current.engagement?.id) ||
      !sameId(approval.sessionId,current.sessionId) || approval.planDigest !== reviewedDigest) return deny('Approval fixture is unavailable or does not bind this plan.');
  const comparison = compareReviewedPlan({reviewedPlan,reviewedDigest,current:normalized,expiresAt:approval.expiresAt,now});
  if (!comparison.matches) return deny('Reviewed plan, scope, identity, or expiry changed.');
  if (!Number.isSafeInteger(actionIndex) || actionIndex < 0 || actionIndex >= reviewedPlan.actions.length ||
      !Array.isArray(usedActionIndexes) || usedActionIndexes.length > reviewedPlan.actions.length || usedActionIndexes.some(i=>!Number.isSafeInteger(i) || i<0 || i>=reviewedPlan.actions.length) ||
      usedActionIndexes.includes(actionIndex)) return deny('Action index is invalid or already used.');
  if (!candidate(invocation)) return deny('Unsupported invocation.');
  // Re-derive the exact action against the current scope and server-owned
  // candidate schema; a digest supplied by the caller is never sufficient.
  const single = prepareReviewPlan({...normalized,actions:[invocation]});
  if (!single.eligible || JSON.stringify(single.plan.actions[0]) !== JSON.stringify(reviewedPlan.actions[actionIndex])) return deny('Invocation differs from the reviewed action or current scope.');
  if (auditWouldSucceed !== true) return deny('Simulated audit persistence unavailable.');
  return {result:'would_pass_fixture_checks',reason:'Simulation only; no authorization, audit, reservation, or execution occurred.',executionEnabled:false};
}
