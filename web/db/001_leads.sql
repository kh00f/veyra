-- Public lead capture only. Apply using a separately privileged migration role.
CREATE TABLE IF NOT EXISTS leads (
  id uuid PRIMARY KEY,
  company_name text NOT NULL,
  contact_name text NOT NULL,
  contact_email text NOT NULL,
  target_description text NOT NULL,
  authorization_attestation boolean NOT NULL CHECK (authorization_attestation),
  demo_preference text NOT NULL CHECK (demo_preference IN ('assisted', 'sandbox', 'either')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'scheduled', 'demo_provisioned', 'converted', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
