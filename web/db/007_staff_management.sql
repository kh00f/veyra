-- Staff account status is changed only through the authenticated, admin-only
-- server workflow. This privilege is never granted to the client runtime role.
BEGIN;
GRANT UPDATE (status) ON users TO veyra_ops_runtime;
COMMIT;
