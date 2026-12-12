-- Structured preparation only: these records MUST NOT be used to dispatch
-- tools or authorize agent execution. Execution remains disabled.
BEGIN;
CREATE TABLE structured_plan_requests (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, engagement_id uuid NOT NULL,
 requested_by_user_id uuid NOT NULL, intent text NOT NULL CHECK(length(btrim(intent)) BETWEEN 1 AND 500),
 snapshot_version smallint NOT NULL DEFAULT 1 CHECK(snapshot_version=1),
 action_snapshot jsonb NOT NULL, scope_snapshot jsonb NOT NULL,
 plan_digest text NOT NULL CHECK(plan_digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT (now()+interval '7 days'),
 UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,engagement_id) REFERENCES engagements(tenant_id,id),
 FOREIGN KEY(tenant_id,requested_by_user_id) REFERENCES users(tenant_id,id)
);
CREATE INDEX structured_plan_tenant_time ON structured_plan_requests(tenant_id,created_at DESC);
CREATE TABLE structured_plan_decisions (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, request_id uuid NOT NULL UNIQUE,
 reviewer_user_id uuid NOT NULL REFERENCES users(id), decision text NOT NULL CHECK(decision IN ('approved','denied')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,request_id) REFERENCES structured_plan_requests(tenant_id,id)
);
CREATE TABLE structured_plan_revocations (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, request_id uuid NOT NULL UNIQUE,
 reviewer_user_id uuid NOT NULL REFERENCES users(id), reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(tenant_id,request_id) REFERENCES structured_plan_requests(tenant_id,id)
);
CREATE TRIGGER structured_requests_immutable BEFORE UPDATE OR DELETE ON structured_plan_requests FOR EACH ROW EXECUTE FUNCTION immutable_event();
CREATE TRIGGER structured_decisions_immutable BEFORE UPDATE OR DELETE ON structured_plan_decisions FOR EACH ROW EXECUTE FUNCTION immutable_event();
CREATE TRIGGER structured_revocations_immutable BEFORE UPDATE OR DELETE ON structured_plan_revocations FOR EACH ROW EXECUTE FUNCTION immutable_event();
ALTER TABLE structured_plan_requests ENABLE ROW LEVEL SECURITY; ALTER TABLE structured_plan_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE structured_plan_decisions ENABLE ROW LEVEL SECURITY; ALTER TABLE structured_plan_decisions FORCE ROW LEVEL SECURITY;
ALTER TABLE structured_plan_revocations ENABLE ROW LEVEL SECURITY; ALTER TABLE structured_plan_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON structured_plan_requests USING (tenant_id=current_tenant_id()) WITH CHECK (tenant_id=current_tenant_id());
CREATE POLICY tenant_isolation ON structured_plan_decisions USING (tenant_id=current_tenant_id()) WITH CHECK (tenant_id=current_tenant_id());
CREATE POLICY tenant_isolation ON structured_plan_revocations USING (tenant_id=current_tenant_id()) WITH CHECK (tenant_id=current_tenant_id());
GRANT SELECT ON structured_plan_requests,structured_plan_decisions,structured_plan_revocations TO veyra_runtime,veyra_ops_runtime;
GRANT INSERT (id,tenant_id,engagement_id,requested_by_user_id,intent,action_snapshot,scope_snapshot,plan_digest) ON structured_plan_requests TO veyra_runtime;
GRANT INSERT (id,tenant_id,request_id,reviewer_user_id,decision,reason) ON structured_plan_decisions TO veyra_ops_runtime;
GRANT INSERT (id,tenant_id,request_id,reviewer_user_id,reason) ON structured_plan_revocations TO veyra_ops_runtime;
COMMIT;
