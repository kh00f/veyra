// A point-in-time, evidence-bearing working report. The caller supplies a
// transaction already restricted to the authenticated principal/tenant, and
// is responsible for writing the audit event before committing it.
const MAX_FINDINGS = 1000;
const MAX_BYTES = 4 * 1024 * 1024;

export class ReportLimitError extends Error {}

export async function buildReport(db, tenantId, engagementId) {
  const engagement = (await db.query(`SELECT e.id,e.tenant_id,t.name AS tenant_name,e.target,e.in_scope,e.out_of_scope,
    e.authorized_by,e.authorization_ref,e.authorization_attestation,e.status,e.created_at
    FROM engagements e JOIN tenants t ON t.id=e.tenant_id WHERE e.id=$1 AND e.tenant_id=$2`,[engagementId,tenantId])).rows[0];
  if (!engagement) return null;
  // Check before materializing potentially large evidence arrays in Node. The
  // final encoded report is checked too, since labels and scope add overhead.
  const size = (await db.query(`SELECT count(*)::int AS count,
    COALESCE(sum(octet_length(title)+octet_length(asset)+octet_length(COALESCE(endpoint,''))+
      octet_length(description)+octet_length(array_to_string(evidence, E'\\n'))+octet_length(COALESCE(cvss,''))),0)::bigint AS bytes
    FROM findings WHERE tenant_id=$1 AND engagement_id=$2`,[tenantId,engagementId])).rows[0];
  if (size.count > MAX_FINDINGS || BigInt(size.bytes) > BigInt(MAX_BYTES)) throw new ReportLimitError('Report exceeds the 1,000 finding or 4 MiB limit.');
  const findings = (await db.query(`SELECT sequence_number,title,state,severity,cvss,asset,endpoint,description,evidence,confidence,discovered_at,updated_at
    FROM findings WHERE tenant_id=$1 AND engagement_id=$2 ORDER BY sequence_number`,[tenantId,engagementId])).rows;
  const generatedAt = new Date().toISOString();
  const date = value => new Date(value).toISOString();
  const lines = [
    'VEYRA / ENGAGEMENT FINDINGS REPORT',
    'CONFIDENTIAL — handle according to your organization’s policies.',
    'Point-in-time working report, not a certification or proof of a completed assessment.',
    'No scans or validation are performed by generating this report.',
    'Finding states reflect the stored lifecycle; unvalidated findings are not confirmed vulnerabilities.',
    '', `Generated (UTC): ${generatedAt}`, `Organization: ${engagement.tenant_name}`, `Engagement ID: ${engagement.id}`,
    `Target: ${engagement.target}`, `Engagement status: ${engagement.status}`, `Created (UTC): ${date(engagement.created_at)}`,
    `Authorization attested: ${engagement.authorization_attestation ? 'yes' : 'no'}`,
    `Authorized by: ${engagement.authorized_by}`, `Authorization reference: ${engagement.authorization_ref}`,
    '', 'IN SCOPE', ...(engagement.in_scope.length ? engagement.in_scope.map(v=>`- ${v}`) : ['- None recorded']),
    '', 'OUT OF SCOPE', ...(engagement.out_of_scope.length ? engagement.out_of_scope.map(v=>`- ${v}`) : ['- None recorded']),
    '', `FINDINGS (${findings.length})`,
    ...(findings.length ? [] : ['No findings recorded. This does not establish that the target is secure or that an assessment was performed.']),
  ];
  for (const f of findings) {
    lines.push('', '────────────────────────────────────────', `VY-${String(f.sequence_number).padStart(3,'0')} / ${f.title}`,
      `Lifecycle state: ${f.state}`, `Severity: ${f.severity}`, `Confidence: ${f.confidence}`, `Asset: ${f.asset}`,
      `Endpoint: ${f.endpoint || 'Not recorded'}`, `CVSS: ${f.cvss || 'Not recorded'}`,
      `Discovered (UTC): ${date(f.discovered_at)}`, `Updated (UTC): ${date(f.updated_at)}`,
      '', 'DESCRIPTION', f.description, '', `EVIDENCE (${f.evidence.length})`, ...f.evidence.flatMap((item,index)=>[`[${index + 1}]`,item]));
  }
  lines.push('', 'END OF REPORT', '');
  const text = lines.join('\n');
  if (Buffer.byteLength(text,'utf8') > MAX_BYTES) throw new ReportLimitError('Report exceeds the 4 MiB limit.');
  return { text, generatedAt, findingCount: findings.length, engagementId: engagement.id };
}
