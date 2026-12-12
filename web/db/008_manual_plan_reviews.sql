-- Non-executable human review records. These are NOT agent approvals and must
-- never be consumed as authorization to dispatch tools or create sessions.
BEGIN;
CREATE TABLE manual_plan_requests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  engagement_id uuid NOT NULL,
  requested_by_user_id uuid NOT NULL,
  intent text NOT NULL CHECK (length(btrim(intent)) BETWEEN 1 AND 500),
  proposed_actions text NOT NULL CHECK (length(btrim(proposed_actions)) BETWEEN 1 AND 6000),
  scope_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,engagement_id) REFERENCES engagements(tenant_id,id),
  FOREIGN KEY (tenant_id,requested_by_user_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX manual_plan_tenant_time ON manual_plan_requests(tenant_id,created_at DESC);
CREATE TABLE manual_plan_decisions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  request_id uuid NOT NULL UNIQUE,
  reviewer_user_id uuid NOT NULL REFERENCES users(id),
  decision text NOT NULL CHECK (decision IN ('endorsed','changes_requested')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,request_id) REFERENCES manual_plan_requests(tenant_id,id)
);
CREATE TRIGGER manual_plan_requests_immutable BEFORE UPDATE OR DELETE ON manual_plan_requests FOR EACH ROW EXECUTE FUNCTION immutable_event();
CREATE TRIGGER manual_plan_decisions_immutable BEFORE UPDATE OR DELETE ON manual_plan_decisions FOR EACH ROW EXECUTE FUNCTION immutable_event();
ALTER TABLE manual_plan_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE manual_plan_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON manual_plan_requests USING (tenant_id=current_tenant_id()) WITH CHECK (tenant_id=current_tenant_id());
ALTER TABLE manual_plan_decisions ENABLE ROW LEVEL SECURITY; ALTER TABLE manual_plan_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON manual_plan_decisions USING (tenant_id=current_tenant_id()) WITH CHECK (tenant_id=current_tenant_id());
GRANT SELECT ON manual_plan_requests,manual_plan_decisions TO veyra_runtime,veyra_ops_runtime;
GRANT INSERT (id,tenant_id,engagement_id,requested_by_user_id,intent,proposed_actions,scope_snapshot) ON manual_plan_requests TO veyra_runtime;
GRANT INSERT (id,tenant_id,request_id,reviewer_user_id,decision,reason) ON manual_plan_decisions TO veyra_ops_runtime;
COMMIT;
