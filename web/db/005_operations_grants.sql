-- DBA creates veyra_ops_runtime LOGIN NOINHERIT BYPASSRLS, non-superuser,
-- non-owner, and with no privileged memberships. Never grant this role to
-- veyra_runtime. This role is server-only and RBAC must gate every call.
BEGIN;
GRANT USAGE ON SCHEMA public TO veyra_ops_runtime;
GRANT SELECT ON tenants, users, engagements, findings, finding_history, audit_events, agent_sessions, plan_approvals, leads TO veyra_ops_runtime;
GRANT INSERT (id,name) ON tenants TO veyra_ops_runtime;
GRANT UPDATE (status) ON tenants TO veyra_ops_runtime;
GRANT INSERT (id,tenant_id,email,role) ON users TO veyra_ops_runtime;
GRANT UPDATE (status) ON engagements, leads TO veyra_ops_runtime;
GRANT INSERT ON audit_events, platform_events TO veyra_ops_runtime;
GRANT SELECT ON platform_events TO veyra_ops_runtime;
GRANT SELECT, INSERT, UPDATE ON web_credentials TO veyra_ops_runtime;
GRANT SELECT, INSERT, UPDATE ON web_sessions TO veyra_ops_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON login_rate_limits TO veyra_ops_runtime;
COMMIT;
