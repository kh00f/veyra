// Fixed aggregate SQL fragments. Only authenticated repository code chooses the
// scope; never interpolate request data. The client additionally relies on RLS.
import { structuredStatus, structuredJoins } from './structured-plans.mjs';

export function dashboardBreakdowns(tenantScoped) {
  const tenant = tenantScoped ? 'WHERE tenant_id=$1' : '';
  const requestTenant = tenantScoped ? 'WHERE p.tenant_id=$1' : '';
  return `
    (SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM engagements ${tenant} GROUP BY status) x) AS engagement_statuses,
    (SELECT COALESCE(jsonb_object_agg(severity,n),'{}'::jsonb) FROM (SELECT severity,count(*)::int AS n FROM findings ${tenant} GROUP BY severity) x) AS finding_severities,
    (SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM (SELECT CASE WHEN d.id IS NOT NULL THEN d.decision WHEN p.expires_at<=now() THEN 'expired' ELSE 'pending' END AS status FROM manual_plan_requests p LEFT JOIN manual_plan_decisions d ON d.request_id=p.id AND d.tenant_id=p.tenant_id ${requestTenant}) q GROUP BY status) x) AS manual_statuses,
    (SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM (SELECT ${structuredStatus} AS status ${structuredJoins} ${requestTenant}) q GROUP BY status) x) AS structured_statuses`;
}
