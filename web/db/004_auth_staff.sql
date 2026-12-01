-- Authentication and administrative operations. Apply as a migration owner.
BEGIN;
CREATE TABLE web_credentials (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE web_sessions (
  token_hash text PRIMARY KEY,
  csrf_hash text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX web_sessions_user ON web_sessions(user_id);
CREATE TABLE login_rate_limits (
  bucket_hash text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE platform_events (
  id uuid PRIMARY KEY,
  actor_user_id uuid REFERENCES users(id),
  tenant_id uuid REFERENCES tenants(id),
  action text NOT NULL,
  subject_id uuid,
  data jsonb,
  ts timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_events_time ON platform_events(ts DESC);
CREATE TRIGGER platform_events_immutable BEFORE UPDATE OR DELETE ON platform_events FOR EACH ROW EXECUTE FUNCTION immutable_event();
COMMIT;
