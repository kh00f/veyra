-- Monotonic revision stamps for NON-EXECUTABLE structured plan preparation.
-- They prevent a review from becoming current again when scope or tenant state
-- is changed and later restored. They are not execution authorization.
BEGIN;
ALTER TABLE tenants ADD COLUMN review_revision bigint NOT NULL DEFAULT 1 CHECK (review_revision > 0);
ALTER TABLE engagements ADD COLUMN review_revision bigint NOT NULL DEFAULT 1 CHECK (review_revision > 0);
CREATE FUNCTION bump_tenant_review_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.review_revision := OLD.review_revision;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.review_revision := OLD.review_revision + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tenant_review_revision BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION bump_tenant_review_revision();
CREATE FUNCTION bump_engagement_review_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.review_revision := OLD.review_revision;
  IF ROW(NEW.target,NEW.in_scope,NEW.out_of_scope,NEW.authorized_by,NEW.authorization_ref,NEW.authorization_attestation,NEW.status)
     IS DISTINCT FROM ROW(OLD.target,OLD.in_scope,OLD.out_of_scope,OLD.authorized_by,OLD.authorization_ref,OLD.authorization_attestation,OLD.status) THEN
    NEW.review_revision := OLD.review_revision + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER engagement_review_revision BEFORE UPDATE ON engagements FOR EACH ROW EXECUTE FUNCTION bump_engagement_review_revision();
-- Pre-migration records lack a provable revision history. NULL intentionally
-- makes them stale; do not backfill with the current version.
ALTER TABLE structured_plan_requests ADD COLUMN engagement_revision bigint CHECK (engagement_revision > 0);
ALTER TABLE structured_plan_requests ADD COLUMN tenant_revision bigint CHECK (tenant_revision > 0);
GRANT INSERT (engagement_revision,tenant_revision) ON structured_plan_requests TO veyra_runtime;
COMMIT;
