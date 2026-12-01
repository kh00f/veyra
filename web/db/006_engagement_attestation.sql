-- Preserve the client's explicit authorization statement. Existing engagements
-- are left unattested and cannot be approved; clients must submit a new request.
BEGIN;
ALTER TABLE engagements ADD COLUMN authorization_attestation boolean NOT NULL DEFAULT false;
GRANT INSERT (authorization_attestation) ON engagements TO veyra_runtime;
COMMIT;
