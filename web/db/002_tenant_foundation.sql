-- Tenant data foundation. Run as a privileged migration role, never as the web role.
-- Tenant RLS is defense in depth, not authentication. The runtime must establish
-- app.tenant_id only from an authenticated, server-side principal.
BEGIN;

CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE users (
  id uuid PRIMARY KEY,
  tenant_id uuid REFERENCES tenants(id),
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('client','employee','admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((role = 'client' AND tenant_id IS NOT NULL) OR (role IN ('employee','admin') AND tenant_id IS NULL))
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

CREATE TABLE engagements (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  target text NOT NULL CHECK (length(btrim(target)) > 0),
  in_scope text[] NOT NULL CHECK (cardinality(in_scope) > 0),
  out_of_scope text[] NOT NULL DEFAULT '{}',
  authorized_by text NOT NULL CHECK (length(btrim(authorized_by)) > 0),
  authorization_ref text NOT NULL CHECK (length(btrim(authorization_ref)) > 0),
  status text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','active','suspended','closed')),
  created_by_user_id uuid NOT NULL,
  finding_counter integer NOT NULL DEFAULT 0 CHECK (finding_counter >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by_user_id) REFERENCES users(tenant_id, id)
);
CREATE INDEX engagements_tenant_created ON engagements (tenant_id, created_at DESC);

CREATE FUNCTION valid_finding_evidence(entries text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(cardinality(entries) > 0 AND NOT EXISTS (
    SELECT 1 FROM unnest(entries) AS item WHERE item IS NULL OR length(btrim(item)) = 0
  ), false)
$$;
CREATE TABLE findings (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  engagement_id uuid NOT NULL,
  sequence_number integer NOT NULL CHECK (sequence_number > 0),
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  state text NOT NULL DEFAULT 'DISCOVERED' CHECK (state IN ('DISCOVERED','POTENTIAL','VALIDATING','VALIDATED','REPORTED')),
  severity text NOT NULL CHECK (severity IN ('None','Low','Medium','High','Critical')),
  cvss text,
  asset text NOT NULL CHECK (length(btrim(asset)) > 0),
  endpoint text,
  description text NOT NULL CHECK (length(btrim(description)) > 0),
  evidence text[] NOT NULL CHECK (valid_finding_evidence(evidence)),
  confidence text NOT NULL CHECK (confidence IN ('low','medium','high')),
  discovered_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, engagement_id, sequence_number),
  FOREIGN KEY (tenant_id, engagement_id) REFERENCES engagements(tenant_id, id)
);
CREATE INDEX findings_tenant_engagement ON findings (tenant_id, engagement_id);
CREATE TABLE finding_history (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  finding_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('DISCOVERED','POTENTIAL','VALIDATING','VALIDATED','REPORTED')),
  at timestamptz NOT NULL DEFAULT now(),
  reason text,
  FOREIGN KEY (tenant_id, finding_id) REFERENCES findings(tenant_id, id)
);
CREATE INDEX finding_history_tenant_finding ON finding_history (tenant_id, finding_id, at);
CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  engagement_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('tool_call','scope_decision','agent_step','engagement','error')),
  tool text,
  input jsonb,
  allowed boolean,
  reason text,
  data jsonb,
  ts timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, engagement_id) REFERENCES engagements(tenant_id, id)
);
CREATE INDEX audit_tenant_engagement_time ON audit_events (tenant_id, engagement_id, ts DESC);
CREATE FUNCTION immutable_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only record cannot be modified'; END;
$$;
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION immutable_event();
CREATE TRIGGER history_immutable BEFORE UPDATE OR DELETE ON finding_history FOR EACH ROW EXECUTE FUNCTION immutable_event();

-- Persistence shape only: no execution, queue, or approval API is enabled yet.
CREATE TABLE agent_sessions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  engagement_id uuid NOT NULL,
  started_by_user_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','awaiting_plan_approval','completed','failed','cancelled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, engagement_id) REFERENCES engagements(tenant_id, id),
  FOREIGN KEY (tenant_id, started_by_user_id) REFERENCES users(tenant_id, id)
);
CREATE TABLE plan_approvals (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  agent_session_id uuid NOT NULL,
  intent text NOT NULL,
  tools text[] NOT NULL,
  targets text[] NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','approved','denied','expired')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  resolved_at timestamptz,
  resolved_by_user_id uuid,
  FOREIGN KEY (tenant_id, agent_session_id) REFERENCES agent_sessions(tenant_id, id),
  FOREIGN KEY (tenant_id, resolved_by_user_id) REFERENCES users(tenant_id, id)
);
CREATE INDEX sessions_tenant_engagement ON agent_sessions (tenant_id, engagement_id, started_at DESC);
CREATE INDEX approvals_tenant_session ON plan_approvals (tenant_id, agent_session_id);

-- Missing or malformed tenant context fails closed; FORCE applies even to a table
-- owner. Superusers and BYPASSRLS roles still bypass Postgres RLS and must not be used.
CREATE FUNCTION current_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY; ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants USING (id = current_tenant_id()) WITH CHECK (id = current_tenant_id());
ALTER TABLE users ENABLE ROW LEVEL SECURITY; ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
ALTER TABLE engagements ENABLE ROW LEVEL SECURITY; ALTER TABLE engagements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON engagements USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
ALTER TABLE findings ENABLE ROW LEVEL SECURITY; ALTER TABLE findings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON findings USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
ALTER TABLE finding_history ENABLE ROW LEVEL SECURITY; ALTER TABLE finding_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON finding_history USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY; ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_events USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
ALTER TABLE agent_sessions ENABLE ROW LEVEL SECURITY; ALTER TABLE agent_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agent_sessions USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
ALTER TABLE plan_approvals ENABLE ROW LEVEL SECURITY; ALTER TABLE plan_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON plan_approvals USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
COMMIT;
