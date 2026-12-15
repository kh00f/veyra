# VEYRA web platform

This independent web application does not modify the CLI or run its agent loop. It reuses the CLI skill loader and router for read-only suggestions. It provides the public landing page and demo-request intake, plus an admin-provisioned client and staff portal at `/portal`. Requests for assisted and sandbox demos are leads for human review, **not scans or automatic sandbox provisioning**.

The portal supports client engagement requests with authorization attestation, staff approval or rejection, tenant-scoped findings and audit views, staff lead review, and administrator provisioning of organizations, client seats and employee accounts. Admins can suspend individual client seats, employees, or whole organizations; suspension revokes their sessions. New accounts must change their temporary password. There is no self-registration, billing, worker, live scanning agent, or tool-execution endpoint. A tool-free assistant using each client account’s configured provider is available to clients with an active attested engagement. Stored agent-session and approval tables are shapes only, not an enforcement mechanism.

## Preview without a database

Node 22.6 or newer is required; the web scripts enable Node’s TypeScript type stripping to import the unchanged CLI skill loader:

```sh
cd web
npm ci
npm run dev
```

The site listens on `0.0.0.0:3000`; set `PORT` to change it. Without the database settings, the landing page and sign-in screen are visible, while lead submission and account APIs return an explicit unavailable response. There are no default credentials or sample accounts.

### Local portal login and Docker PostgreSQL

Starting the web server does not start or discover the database automatically. If the sign-in API says **“Account services are not configured,”** the server did not receive one or more of `DATABASE_URL`, `OPERATIONS_DATABASE_URL`, or `APP_ORIGIN`. For local development, copy `web/.env.example` to `web/.env`, replace the sample database name, ports and passwords with the settings for the **existing** database, then restart `npm run dev`:

```sh
cd web
cp .env.example .env
# Edit .env using the existing database's connection details, then:
npm run dev
```

When Node runs directly on your Mac and PostgreSQL is in Docker, connect through the port Docker publishes on the Mac (often `127.0.0.1:5432`). If Node is also in Docker, use the database service/container DNS name and its internal port instead; `localhost` would refer to the web container. `DATABASE_URL` must connect as `veyra_runtime`, and `OPERATIONS_DATABASE_URL` as `veyra_ops_runtime`, both to the same existing database. `APP_ORIGIN` must exactly match the browser origin, usually `http://localhost:3000` for local development. The app loads `web/.env` first and then the repository-root `.env` as a fallback; exported environment variables take precedence. Startup logs list missing variable names only, never their values.

This configuration change does **not** create or migrate the database. Do not rerun migrations, recreate the Docker volume, or run the admin bootstrap to fix this message; those actions can alter or strand existing account data. Preserve the original `VEYRA_PROVIDER_SETTINGS_KEY` if provider keys were already saved. `.env` files are ignored by Git and must never be committed.

An explicitly temporary E2B preview embedded cross-site can opt in to `VEYRA_EMBEDDED_PREVIEW=1` with its exact `https://<port>-<sandbox>.e2b.app` `APP_ORIGIN` and a non-production `NODE_ENV`. This uses Secure, host-only, `SameSite=None; Partitioned` cookies because browsers do not send `SameSite=Strict` cookies inside a cross-site frame. If cookies are blocked entirely, the explicitly enabled preview also returns a session token to browser JavaScript and keeps it in tab-scoped session storage as a fallback. Unlike an HttpOnly cookie, that token is accessible to scripts and is unsuitable for production. Exact-origin and CSRF checks remain enforced; `SameSite=None` is a weaker cross-site setting and this mode must never be used for production or real client data. The application still sends `frame-ancestors 'none'`; this cookie option does not relax embedding policy. Browser support for partitioned cookies and the hosting preview's frame policy are required. Normal deployments keep `SameSite=Strict`.

## Database and first administrator

For a **new dedicated PostgreSQL database**, a DBA must first create the following separate LOGIN roles and grant database connection privileges. Manage passwords outside this repository and use a secure database connection:

- `veyra_runtime`: `NOINHERIT NOBYPASSRLS`, non-superuser, no create-role/create-database/replication privileges, no privileged-role memberships and no ownership of application tables. This connection submits public leads and serves tenant-scoped client data.
- `veyra_ops_runtime`: `NOINHERIT BYPASSRLS`, non-superuser, no create-role/create-database/replication privileges, no privileged-role memberships and no ownership of application tables. This **privileged server-only** connection authenticates users and supports staff oversight. Never grant this role to `veyra_runtime` or expose its credentials to a browser.

For example, a DBA can create roles without embedding passwords in SQL, then provision credentials securely using their normal secret-management procedure:

```sql
CREATE ROLE veyra_runtime LOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE veyra_ops_runtime LOGIN NOINHERIT BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
-- Grant CONNECT on the dedicated database to each role; restrict network and schema access.
```

Create the database and apply the migrations **once, in order**, using a separate, appropriately privileged migration connection that owns the tables. Back up an existing database and test its migration path first. These files are not a migration runner and are not generally repeatable:

```sh
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/001_leads.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/002_tenant_foundation.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/003_runtime_grants.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/004_auth_staff.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/005_operations_grants.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/006_engagement_attestation.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/007_staff_management.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/008_manual_plan_reviews.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/009_structured_plan_reviews.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/010_provider_settings.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/011_review_revisions.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/012_client_provider_settings.sql
psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/013_password_reset.sql
```

Structured plan reviews created before migration 011 become permanently stale because their historical scope and tenant revisions cannot be proven. Submit new reviews if needed. These records are still preparation only and do not authorize execution.

Existing engagements created before migration 006 are marked unattested; staff cannot approve them. Reject them and have the client submit a new request with attestation. The database roles must exist before their respective grants run.

Set the following **server-side** environment variables (do not commit credentials):

- `DATABASE_URL`: connection as `veyra_runtime`.
- `OPERATIONS_DATABASE_URL`: connection as `veyra_ops_runtime` to the same database.
- `VEYRA_PROVIDER_SETTINGS_KEY`: a deployment-managed, uniformly random 32-byte key encoded as 64 hexadecimal characters. Required to store or use per-account API keys; supply it through a server-side secret manager, not source control or browser configuration.
- `APP_ORIGIN`: the exact public HTTPS origin, e.g. `https://portal.example.com`, with no trailing slash or path. It is used for origin checks. HTTP is accepted only for `localhost`/`127.0.0.1` development; Secure cookies require HTTPS except where the browser treats localhost as secure.

With the migrations and roles in place, create the first administrator from a trusted interactive terminal:

```sh
OPERATIONS_DATABASE_URL="$OPERATIONS_DATABASE_URL" node scripts/bootstrap-admin.mjs admin@example.com
```

The bootstrap prompts twice for a password without echo; passwords are not passed in command arguments. Use a strong unique password of at least 12 characters. Bootstrap is serialized and refuses to run if any administrator exists. This first password is the administrator's chosen password and is not automatically marked temporary. After signing in at `/portal`, an administrator can provision an organization and initial client seat, add seats, and provision staff employees from Staff accounts. Deliver temporary credentials through a separate secure channel; each client must change the password before accessing their workspace. Client users can request password-reset help from their account page; the request appears on that client seat in the administrator's Client accounts view. An administrator-triggered reset revokes all active sessions and requires the client to set a new password at the next sign-in; the administrator never sets or receives that password. The portal does not send email notifications.

## Working reports

In an engagement’s detail view, clients and authorized staff can download a confidential UTF-8 `.txt` working report. It includes the recorded scope, authorization details, finding lifecycle states, descriptions and evidence as of a single database snapshot. It does not perform scans, validate findings, certify security, or automatically change finding states. Unvalidated findings remain explicitly labeled. An empty report is not evidence of an assessment or a clean result; currently no web endpoint creates findings and no execution is enabled.

Report generation requires an authenticated, CSRF-protected request and records an append-only `report.generated` event with actor, timestamp and count, not the evidence itself. The event records generation, not proof that the browser saved the file. The report exists in the response and downloaded file, not in server-side report storage; protect the browser, download location, backups and subsequent sharing. Files have no access controls once downloaded. Reports refuse rather than silently truncate above 1,000 findings or 4 MiB. PDF, signed/immutable report archives, historical versions, and human report publication/review workflows are not implemented. Real PostgreSQL snapshot and concurrency behavior requires deployment validation.

## Per-account AI providers

Each **client seat** has its own provider configuration and key, not a shared organizational or platform key. An administrator must provide a unique OpenRouter key and model when creating an organization (including converting a demo request) or an additional client seat. To assign or replace an owner-provided key for an existing client, open **Client accounts → View seats → Assign OpenRouter**. The owner can disconnect their own supplied key there. The same API key cannot be assigned to multiple client seats; the database stores a keyed fingerprint to reject duplicates, not the plaintext key. This check does not determine whether two distinct keys belong to the same upstream account.

Clients open **AI provider** to disconnect an owner-provided key and configure their own OpenRouter, Anthropic (Claude), or DeepSeek key and model. The server uses fixed provider endpoints; arbitrary URLs are not accepted. Clients must enter their current account password to disconnect or change settings, with rate limiting, session and account rechecks and audit. After the client takes control, the administrator can see provider, model and connection status, but cannot replace or disconnect the client-owned configuration through the portal. Server operators and database/secret administrators remain a privileged trust boundary; a compromised server holding the encryption key can access credentials.

Disconnecting removes the active encrypted key from VEYRA, but historical PostgreSQL versions, WAL and backups may retain ciphertext. It does **not** invalidate the key at the provider. Revoke it separately in the provider's console if required. A request already sent cannot be recalled. Stored keys are never returned to either portal, validated with the provider, or included in audit data. Key validity, model availability and upstream charges are the provider account holder’s responsibility. Changes do not enable agent tools or scanning.

**Upgrade:** migration 012 does not copy the old platform-wide key to existing accounts. After upgrade, existing clients cannot chat until an administrator assigns each a distinct key, or the client configures their own. The legacy singleton remains in the database for administrative cleanup but is never used by chat; its old settings can be cleared under **Legacy provider**. Back up the database before applying migration 012. Do not reapply previous migrations.

Each key is encrypted using AES-256-GCM with `VEYRA_PROVIDER_SETTINGS_KEY`, and its encryption context binds it to its tenant, account and provider. The duplicate-key fingerprint is keyed with the same deployment secret. Preserve this key with protected recovery backups: changing or losing it makes existing encrypted keys unavailable and invalidates uniqueness checks across old and newly entered keys. Master-key rotation and fingerprint re-keying are not implemented. Restrict access to database, host environment and secrets. This is not production-ready without independent review, MFA, hardened secrets management, monitoring and a rotation/recovery process. Never place real keys in the temporary preview or send them in chat.

## Authenticated client CLI download

Clients can download the checked-out CLI source archive from **AI provider** after configuring a provider key they own. The client must re-enter the account password and acknowledge that the archive contains a copy of the provider key. Administrator-provided organization keys are not exportable. The endpoint is client-role-only, CSRF protected, rate limited, checks the key owner and provider revision, and audits provider/model/version without recording the key. The audit records package generation, not proof that the browser saved the file. The archive is generated in memory, returned with `no-store`, and keeps `.env` mode `0600`; base64 in `.env` is encoding, not encryption. The portal never returns the key as JSON. Treat both the archive and installed `.env` as secrets; revoke an exposed key with the upstream provider.

The archive uses the source and lockfile from this deployment, not GitHub. Its macOS/Linux installer refuses to overwrite an existing installation, installs under `~/.local/share/veyra-client` by default, and provides `veyra-client` in `~/.local/bin`. It requires Node.js 22+ and npm. The CLI provider credential is the only account configuration included; website passwords, session tokens, portal/database credentials, engagements and audit records are not exported. Local execution still requires user-defined engagements and per-action approval. Downloading the CLI does not enable web execution or scanning. See [CLI_DOWNLOAD.md](CLI_DOWNLOAD.md) for user instructions and limitations.

## Tool-free web assistant

The chat is available to client accounts in **Agent workspace**, after staff review and activation of an attested engagement. Responses are returned as complete messages, not streamed. Before sending, the client sees and consents to the current provider and model. Consent is bound to the provider configuration revision; if it changes, the workspace must be refreshed and consent confirmed again. Prompt text, selected recent conversation and provider configuration go to the chosen provider and potentially its model provider. Review provider retention and billing policies; do not enter secrets or confidential information without authorization.

VEYRA does not invoke the CLI agent loop, tools, target requests or scans through this interface. Responses are untrusted model text, not verified findings. Select a model without built-in browsing or external actions: provider capabilities vary and the model denylist is not exhaustive. Conversation remains in the page only; refresh, sign-out, engagement change or clearing discards it. Up to 14 recent messages accompany each new message; each message is capped at 8,000 characters and the transmitted conversation at 48 KB, regardless of the model’s larger advertised context window. Audit records actor, engagement, request ID, provider, model and requested/completed/failed status, not messages or keys. The outbound request starts after audit commits and requires an authenticated client, active attested engagement, CSRF and consent. Requests are limited to 10 per user per 15 minutes. Changes or suspension cannot recall an already-sent request, and rechecks are not a guarantee that an in-flight response cannot race with revocation.

## Agent worker work in progress

The planned deployment uses Docker and OpenRouter. The [worker prototype](agent-worker/README.md) exercises the CLI loop with tools disabled and a separately mediated provider request. It is **not connected to the portal**, has not been tested in Docker, and cannot scan. No OpenRouter credential is configured by this repository; keep future credentials in server-side secrets, never in browser code or chat.

## Read-only CLI skill suggestions

In Agent workspace, a signed-in client can select an active, attested engagement and enter a short task to get a keyword-based skill suggestion from the existing CLI `loadSkills` and `routeSkill` functions. Skills remain deployment-managed files under the repository's `skills/` directory and are read on demand. The response contains only skill metadata, not the skill body or tool list. This is deterministic routing, **not an agent, model response, scan or tool execution**. It does not contact the target or a provider. The selected skill is not an executable plan or authorization.

The request requires CSRF protection and an engagement in the caller's tenant; an audit event records the actor and matched skill ID, not the task text. Do not put credentials or secrets in the task. The task remains in the browser until cleared or signed out. Restrict who can edit the disk-based skill files and deploy the repository's `src/skills/loader.ts` and `skills/` alongside `web/`; if they or Node's type stripping are unavailable, suggestions fail closed. This endpoint currently has no dedicated per-user rate limit; add one before production exposure.

The local CLI loop now asks for approval of each unsafe or scope-required invocation, including its exact input, and refuses these calls when no interactive callback exists. A regression test uses an inert tool and stubbed provider. This is not an isolation boundary: subprocess expansion, DNS, redirects and other egress still require independent controls, so web execution remains disabled. Action inputs may be displayed and written to the local audit log; do not put secrets in tool arguments.

## Manual plan reviews

Clients can submit a free-text proposal for an active attested engagement; staff can record one decision with a reason, either endorsement for discussion or a request for changes. Requests capture an immutable scope snapshot, expire after seven days if undecided, and generate audit events. Review requires the organization and engagement to remain active and the scope to match the snapshot. Lists show at most 200 requests; there is no pagination. Do not submit passwords, API keys or other secrets: submissions and decisions are stored as entered, without automatic secret redaction.

**This is discussion only, not execution approval.** Proposed actions and targets are client supplied and are not automatically validated against scope; an endorsement does not authorize or start an agent, session, scan or tool. A separate, enforceable approval and execution boundary remains necessary. Application-level immutability does not protect against database owners or superusers.

## Dashboards and structured decision preparation

The client overview counts its own organization's active and pending engagements, findings and pending plan reviews. The staff overview counts active organizations and engagements, pending reviews, open demo requests and findings across tenants. The default dashboard visualizes engagement status, review outcomes and finding severity; staff also see demo-intake status. Counts are database aggregates from a single snapshot, not the capped lists; refresh them manually. Bars represent each category as a share of its own chart total. Empty charts mean no recorded data, not a completed assessment. No agent activity is currently available.

In the Agent workspace, clients can submit an immutable versioned snapshot containing one proposed `http_request` GET or HEAD HTTPS URL, its exact inputs and current scope and authorization metadata. Staff can approve or deny the preparation record with a reason and revoke an approval. Pending and approved records expire seven days after submission; denials remain recorded. The current organization and engagement must be active and attested, the snapshot must still match and a server-owned policy must still generate the same digest for a decision. The portal marks records stale when scope or account state changes, including if those values are later restored. Submission, decision and revocation generate audit events. Lists show up to 200 records and are not paginated. Do not include credentials or secrets in the URL or intent; data is stored as entered without secret redaction.

**These decisions are preparation only and must never be used to authorize execution.** There is no agent-session binding, atomic action consumption, durable execution approval gate, network isolation or worker. The URL check does not resolve DNS or validate real network destinations. Expiry, suspension and revocation cannot cancel an in-flight request. Before any execution, design and independently verify those missing controls, secret handling and concurrency against actual infrastructure. Application immutability does not protect against owners or superusers.

## Security boundary and deployment limits

`veyra_ops_runtime` bypasses row-level security and is a sensitive server boundary. The code checks its role properties and gates routes by session and role, but compromise of this connection can access cross-tenant records. Tenant RLS is defense in depth: tenant context is a PostgreSQL setting that the runtime role can set, **not authentication or protection against arbitrary SQL or a compromised server**. Server code must derive `{tenantId, userId}` exclusively from the authenticated principal. Normal runtime roles cannot alter immutable event/history rows; owners and superusers can. Restrict schema creation, database access, and secrets; audit privileged access.

Sessions use hashed tokens, 12-hour Secure host-only cookies, CSRF tokens and exact-origin checks. Passwords use scrypt. Login/password attempts have database-backed limits; public lead limiting is only process-local. Behind a reverse proxy, the socket address can be the proxy rather than the end user, so the current IP-based limits can group all users and are not a sufficient abuse-control strategy. Add appropriate trusted-proxy-aware, distributed rate limiting and spam protection before internet exposure. List endpoints are capped (up to 500 records, or 200 per audit source) and are not paginated.

This is **not production-ready**. Validate migrations, privileges, real PostgreSQL RLS and concurrent session/revocation behavior on the target infrastructure. Arrange independent security review, MFA, credential recovery, monitoring, retention/cleanup policies, TLS/reverse-proxy configuration, and operational incident procedures. Revocation cannot cancel a request already in flight. The default `npm test` suite uses PGlite and non-owner roles. A separate opt-in test has also passed on a disposable PostgreSQL 16.16 cluster, including migrations, role isolation, login, reports, manual review and selected concurrent decision, suspension and password-change cases; this is not validation of your deployment or a comprehensive concurrency/security audit.

Existing CLI tools are deliberately not exposed: plan authorization and generic scope enforcement are not sufficiently enforced in the current execution path, finding evidence may be empty, and network fetch is unrestricted. Before enabling target-tool execution, build and independently validate a web-only execution boundary, persisted human approval, tool-layer scope and evidence enforcement, network/egress controls, tenant-scoped worker isolation and audit. The CLI continues to use its existing file store.

## PostgreSQL integration test (disposable cluster only)

`test/real-postgres.test.mjs` is skipped by default. It creates VEYRA roles and migrations and performs writes, so run it **only against a brand-new isolated disposable PostgreSQL cluster**, never a shared or production cluster. It requires a sufficiently privileged test connection and refuses to start if the VEYRA roles or public schema objects already exist. It does not remove created roles or schema afterward; dispose of the entire cluster when done. Set the URL using your secure local environment, then run:

```sh
VEYRA_DISPOSABLE_POSTGRES=1 node --experimental-strip-types --test test/real-postgres.test.mjs
```

The test reads the connection string from `VEYRA_TEST_DATABASE_URL`; do not put real deployment secrets in test output or a committed file. Test the exact target version and configuration separately.

## Offline execution-safety research

`lib/execution-policy.mjs` is a plan-review consistency prototype, not an execution gate. The structured preparation API uses a fixed candidate profile to create non-executable snapshots; there is no worker integration and it never contacts a target. A matching plan digest does not constitute human approval. It deliberately rejects many target/scope forms and does not enforce DNS, redirects, egress, subprocess isolation, or tool execution. See [EXECUTION_ROADMAP.md](EXECUTION_ROADMAP.md) for the remaining safety and delivery steps. The client Agent workspace can submit prompts to the tool-free assistant described above, but it cannot start scanning sessions or invoke tools. Agent execution remains disabled.

## Offline tool-boundary lab

`lib/tool-boundary-lab.mjs` simulates review and invocation checks for a narrow, non-executable `http_request` candidate. It cannot run a tool or verify a real approval, persist an audit or prevent replay. Its caller-supplied fixtures are never authorization. A separate isolated test exercises the unchanged CLI tool with a stubbed `fetch`; it is skipped if Node lacks `--experimental-strip-types`. No web execution has been enabled. See [TOOL_BOUNDARY_LAB.md](TOOL_BOUNDARY_LAB.md) for the candidate, limitations and prerequisites.

## Landing-page motion

The landing page uses Lenis for smooth wheel scrolling and CSS-sticky scenes whose diagrams, radar and counters are scrubbed from scroll progress. Its canvas is decorative and makes no network requests. On narrow/short viewports, if content does not fit, or with reduced motion, scenes use normal static layout. Reduced motion also skips the boot and stops the canvas. The boot can be skipped on interaction and is shown once per browser session.

The operations feed and Veyra FAQ are illustrative and scripted; they are not connected to an LLM or an agent. Chat state remains in the page only and is not persisted on reload. The mascot welcome can be skipped and is shown once per browser session.

## Optional browser regression

The chat browser test is skipped by default. To run it, install `playwright-core` without saving it, provide a trusted Chromium executable in `VEYRA_TEST_BROWSER`, and run `node --test test/chat-browser.test.mjs` from `web/`. It uses mocked APIs and does not contact OpenRouter.

### CLI compatibility and distribution

Direct Anthropic and DeepSeek provider adapters are tested with stubbed provider responses, not live services. Authenticated client CLI downloads now package the checked-out source with the client's own provider and model configuration. The downloadable provider key is intentionally explicit, user-owned, audited without its value, and excluded for administrator-provided keys. Web execution remains disabled; the CLI's local approval prompts do not contain external programs or guarantee network scope.
