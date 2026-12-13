-- One independently configured credential per client seat. Existing shared
-- credentials are intentionally not copied to client accounts.
BEGIN;
CREATE TABLE client_provider_settings (
 user_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 provider text NOT NULL CHECK (provider IN ('openrouter','anthropic','deepseek')),
 model text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
 key_envelope text,
 key_fingerprint text UNIQUE CHECK (key_fingerprint ~ '^[a-f0-9]{64}$'),
 CHECK ((key_envelope IS NULL) = (key_fingerprint IS NULL)),
 ownership text NOT NULL CHECK (ownership IN ('owner','client')),
 revision uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id)
);
ALTER TABLE client_provider_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_provider_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY client_provider_tenant ON client_provider_settings USING (tenant_id=current_tenant_id()) WITH CHECK (tenant_id=current_tenant_id());
-- The unprivileged tenant role has no access to ciphertext or fingerprints;
-- the operations API must authenticate and bind every request to a principal.
GRANT SELECT,INSERT,UPDATE,DELETE ON client_provider_settings TO veyra_ops_runtime;
COMMIT;
