// Experimental, offline plan-review policy. This module does not dispatch tools,
// contact a target, persist approvals, or authorize execution. The web server
// uses it only to form non-executable review snapshots. A deployment must NOT
// treat a successful review as an
// execution capability: DNS, redirects, subprocesses, egress, approval races,
// tenant isolation, and tool-layer enforcement still require a real boundary.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const PARAM = /^[a-z][a-zA-Z0-9_]{0,63}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const refuse = reason => ({ eligible: false, reason });
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function domain(raw) {
  if (typeof raw !== 'string' || raw.length > 253 || !/^[a-z0-9.-]+$/i.test(raw)) return null;
  const value = raw.toLowerCase().replace(/\.$/, '');
  const labels = value.split('.');
  if (labels.length < 2 || labels.some(label => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
  if (labels.at(-1) === 'localhost' || labels.at(-1) === 'local' || !/[a-z]/.test(labels.at(-1))) return null;
  // WHATWG interprets forms such as 127.1, hex, and octal as IPs too. Do not
  // silently normalize those to IP literals or let them bypass domain checks.
  try { const parsed = new URL(`https://${value}/`).hostname; if (parsed !== value || isIP(parsed)) return null; } catch { return null; }
  return value;
}
function scopePattern(raw) {
  if (typeof raw !== 'string' || raw !== raw.trim()) return null;
  const wildcard = raw.startsWith('*.');
  const name = domain(wildcard ? raw.slice(2) : raw);
  return name ? { name, wildcard } : null;
}
function matches(host, pattern) { return pattern.wildcard ? host === pattern.name || host.endsWith(`.${pattern.name}`) : host === pattern.name; }
function targetURL(raw) {
  if (typeof raw !== 'string' || raw.length > 2000 || !raw.startsWith('https://')) return null;
  // Deliberately narrow: no IPs, credentials, ports, query, fragments,
  // percent-encoding or ambiguous path syntax. No DNS resolution is attempted.
  const m = /^https:\/\/([a-z0-9.-]+)(\/[a-z0-9._~\/-]*)?$/i.exec(raw);
  if (!m) return null;
  const host = domain(m[1]); if (!host) return null;
  const path = m[2] || '/';
  if (path.split('/').some(segment => segment === '.' || segment === '..')) return null;
  return { host, url:`https://${host}${path}` };
}
function normalizedScope(engagement) {
  if (!Array.isArray(engagement.inScope) || !engagement.inScope.length || engagement.inScope.length > 100 || !Array.isArray(engagement.outOfScope) || engagement.outOfScope.length > 100) return null;
  const inside = Array.from(engagement.inScope,scopePattern), outside = Array.from(engagement.outOfScope,scopePattern);
  if (inside.some(v=>!v) || outside.some(v=>!v)) return null;
  const serialize = p => `${p.wildcard ? '*.' : ''}${p.name}`;
  return { inside, outside, hash:digest(JSON.stringify({inScope:inside.map(serialize).sort(),outOfScope:outside.map(serialize).sort()})) };
}
function normalizeAction(action, profiles, scope) {
  if (!isRecord(action) || Object.keys(action).sort().join(',') !== 'input,tool' || (typeof action.tool !== 'string' || !TOOL_NAME.test(action.tool)) || !Object.hasOwn(profiles,action.tool)) return null;
  const profile = profiles[action.tool];
  if (!isRecord(profile) || profile.scopeRequired !== true || typeof profile.safe !== 'boolean' || !isRecord(profile.parameters) || !PARAM.test(profile.targetField || '')) return null;
  const names = Object.keys(profile.parameters).sort();
  if (!names.length || names.length > 20 || names.some(n=>!PARAM.test(n) || !['string','boolean','integer'].includes(profile.parameters[n])) || profile.parameters[profile.targetField] !== 'string') return null;
  if (!isRecord(action.input) || Object.keys(action.input).sort().join(',') !== names.join(',')) return null;
  const normalized = Object.create(null), parameters = Object.create(null);
  for (const key of names) {
    const value = action.input[key], type = profile.parameters[key]; parameters[key] = type;
    if (type === 'string' && typeof value === 'string') { if (value.length > 2000 || /[\u0000-\u001f\u007f]/.test(value)) return null; normalized[key] = value; }
    else if (type === 'boolean' && typeof value === 'boolean') normalized[key] = value;
    else if (type === 'integer' && typeof value === 'number' && Number.isSafeInteger(value)) normalized[key] = value;
    else return null;
  }
  const target = targetURL(normalized[profile.targetField]);
  if (!target || scope.outside.some(p=>matches(target.host,p)) || !scope.inside.some(p=>matches(target.host,p))) return null;
  normalized[profile.targetField] = target.url;
  const profileDigest = digest(JSON.stringify({safe:profile.safe,scopeRequired:profile.scopeRequired,targetField:profile.targetField,parameters}));
  return { tool:action.tool, input:normalized, target:target.url, inputDigest:digest(JSON.stringify(normalized)), profileDigest };
}

/**
 * Construct a deterministic, bounded plan for human review only. `profiles`
 * must be a trusted server-owned adapter allowlist, never supplied by an API
 * client or model. It describes exact typed parameters and the target field.
 * The web uses a fixed candidate profile for review only; there are no executing adapters.
 */
export function prepareReviewPlan({ tenantId, engagement, sessionId, intent, actions, profiles = Object.create(null) } = {}) {
  if (!UUID.test(tenantId || '') || !UUID.test(sessionId || '') || !isRecord(engagement) || !UUID.test(engagement.id || '') || engagement.tenantId !== tenantId || engagement.status !== 'active' || engagement.attestation !== true) return refuse('Active, attested tenant engagement required.');
  if (typeof intent !== 'string' || !intent.trim() || intent.length > 500 || /[\u0000-\u001f\u007f]/.test(intent)) return refuse('Invalid intent.');
  if (!Array.isArray(actions) || !actions.length || actions.length > 20 || !isRecord(profiles)) return refuse('Invalid or empty action list.');
  const scope = normalizedScope(engagement); if (!scope) return refuse('Unsupported engagement scope.');
  const prepared = Array.from(actions,action => normalizeAction(action,profiles,scope));
  if (prepared.some(item=>!item)) return refuse('Unsupported tool, input, target, or scope.');
  const plan = { version:1, tenantId:tenantId.toLowerCase(), engagementId:engagement.id.toLowerCase(), sessionId:sessionId.toLowerCase(), intent:intent.trim(), scopeDigest:scope.hash, actions:prepared };
  return { eligible:true, plan, planDigest:digest(JSON.stringify(plan)) };
}

/**
 * Check a reviewed snapshot for identity, scope, expiration, and exact action
 * drift. This is an offline consistency check, not an execution authorization.
 * The caller must independently authenticate the reviewer and load immutable
 * approval state from trusted storage in an atomic execution-boundary design.
 */
export function compareReviewedPlan({ reviewedDigest, reviewedPlan, current, now = Date.now(), expiresAt } = {}) {
  let actualDigest; try { if (isRecord(reviewedPlan)) actualDigest = digest(JSON.stringify(reviewedPlan)); } catch { /* malformed snapshots fail closed */ }
  if (typeof reviewedDigest !== 'string' || !HASH.test(reviewedDigest) || !actualDigest || actualDigest !== reviewedDigest) return { matches:false, reason:'Invalid reviewed snapshot.' };
  const expiry = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(now) || !Number.isFinite(expiry) || expiry <= now) return { matches:false, reason:'Review expired.' };
  const regenerated = prepareReviewPlan(current);
  if (!regenerated.eligible || regenerated.planDigest !== reviewedDigest) return { matches:false, reason:'Plan, identity, or scope changed.' };
  return { matches:true, reason:'Snapshot matches; no execution authorization granted.' };
}
