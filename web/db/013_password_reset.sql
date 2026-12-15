-- Client password-reset requests and owner-triggered next-login password changes.
BEGIN;
ALTER TABLE users ADD COLUMN password_reset_requested_at timestamptz;
GRANT UPDATE (password_reset_requested_at) ON users TO veyra_ops_runtime;
GRANT UPDATE (must_change_password) ON web_credentials TO veyra_ops_runtime;
COMMIT;
