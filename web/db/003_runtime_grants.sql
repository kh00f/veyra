-- A DBA must create a LOGIN role named veyra_runtime first (NOINHERIT, NOBYPASSRLS),
-- and grant access to the database separately. It must not own these tables and
-- must not be a member of a privileged role. Do not put passwords in this file.
BEGIN;
GRANT USAGE ON SCHEMA public TO veyra_runtime;
-- The public lead handler can submit records, but cannot read the queue.
GRANT INSERT (id, company_name, contact_name, contact_email, target_description, authorization_attestation, demo_preference) ON leads TO veyra_runtime;
GRANT SELECT ON tenants, users, engagements, findings, finding_history, audit_events, agent_sessions, plan_approvals TO veyra_runtime;
GRANT INSERT (id, tenant_id, target, in_scope, out_of_scope, authorized_by, authorization_ref, created_by_user_id) ON engagements TO veyra_runtime;
GRANT UPDATE (finding_counter) ON engagements TO veyra_runtime;
GRANT INSERT (id, tenant_id, engagement_id, sequence_number, title, severity, cvss, asset, endpoint, description, evidence, confidence) ON findings TO veyra_runtime;
GRANT INSERT ON finding_history, audit_events TO veyra_runtime;
GRANT UPDATE (state, updated_at) ON findings TO veyra_runtime;
-- Deliberately no client writes to engagement approval state, sessions, or plan approvals.
COMMIT;
