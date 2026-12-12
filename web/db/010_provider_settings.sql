-- Server-wide provider configuration. Apply as migration owner; the tenant
-- runtime has no access. The encryption key must live outside PostgreSQL.
BEGIN;
CREATE TABLE provider_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
  key_envelope text,
  updated_at timestamptz,
  updated_by_user_id uuid REFERENCES users(id)
);
INSERT INTO provider_settings (singleton,model) VALUES (true,'openrouter/free');
GRANT SELECT ON provider_settings TO veyra_ops_runtime;
GRANT UPDATE (model,key_envelope,updated_at,updated_by_user_id) ON provider_settings TO veyra_ops_runtime;
COMMIT;
