# VEYRA web platform

This independent web application does not modify the CLI or run its agent loop. It reuses the CLI skill loader and router for read-only suggestions. It provides the public landing page and demo-request intake, plus an admin-provisioned client and staff portal at `/portal`. Requests for assisted and sandbox demos are leads for human review, **not scans or automatic sandbox provisioning**.

The portal supports client engagement requests with authorization attestation, staff approval or rejection, tenant-scoped findings and audit views, staff lead review, and administrator provisioning of organizations, client seats and employee accounts. Admins can suspend individual client seats, employees, or whole organizations; suspension revokes their sessions. New accounts must change their temporary password. There is no self-registration, billing, worker, live scanning agent, or tool-execution endpoint. A tool-free OpenRouter assistant is available to clients with an active attested engagement. Stored agent-session and approval tables are shapes only, not an enforcement mechanism.

## Preview without a database

Node 22.6 or newer is required; the web scripts enable Node’s TypeScript type stripping to import the unchanged CLI skill loader:

```sh
cd web
npm ci
npm run dev
```

The site listens on `0.0.0.0:3000`; set `PORT` to change it. Without the database settings, the landing page and sign-in screen are visible, while lead submission and account APIs return an explicit unavailable response. There are no default credentials or sample accounts.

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
```

Structured plan reviews created before migration 011 become permanently stale because their historical scope and tenant revisions cannot be proven. Submit new reviews if needed. These records are still preparation only and do not authorize execution.

Existing engagements created before migration 006 are marked unattested; staff cannot approve them. Reject them and have the client submit a new request with attestation. The database roles must exist before their respective grants run.

Set the following **server-side** environment variables (do not commit credentials):

- `DATABASE_URL`: connection as `veyra_runtime`.
- `OPERATIONS_DATABASE_URL`: connection as `veyra_ops_runtime` to the same database.
- `VEYRA_PROVIDER_SETTINGS_KEY`: a deployment-managed, uniformly random 32-byte key encoded as 64 hexadecimal characters. Required to store or use an OpenRouter API key; supply it through a server-side secret manager, not source control or browser configuration.
- `APP_ORIGIN`: the exact public HTTPS origin, e.g. `https://portal.example.com`, with no trailing slash or path. It is used for origin checks. HTTP is accepted only for `localhost`/`127.0.0.1` development; Secure cookies require HTTPS except where the browser treats localhost as secure.

With the migrations and roles in place, create the first administrator from a trusted interactive terminal:

```sh
OPERATIONS_DATABASE_URL="$OPERATIONS_DATABASE_URL" node scripts/bootstrap-admin.mjs admin@example.com
```

The bootstrap prompts twice for a password without echo; passwords are not passed in command arguments. Use a strong unique password of at least 12 characters. Bootstrap is serialized and refuses to run if any administrator exists. This first password is the administrator's chosen password and is not automatically marked temporary. After signing in at `/portal`, an administrator can provision an organization and initial client seat, add seats, and provision staff employees from Staff accounts. Deliver temporary credentials through a separate secure channel; each client must change the password before accessing their workspace. No email delivery, password reset, administrator management UI, or recovery workflow is implemented.

## Working reports

In an engagement’s detail view, clients and authorized staff can download a confidential UTF-8 `.txt` working report. It includes the recorded scope, authorization details, finding lifecycle states, descriptions and evidence as of a single database snapshot. It does not perform scans, validate findings, certify security, or automatically change finding states. Unvalidated findings remain explicitly labeled. An empty report is not evidence of an assessment or a clean result; currently no web endpoint creates findings and no execution is enabled.

Report generation requires an authenticated, CSRF-protected request and records an append-only `report.generated` event with actor, timestamp and count, not the evidence itself. The event records generation, not proof that the browser saved the file. The report exists in the response and downloaded file, not in server-side report storage; protect the browser, download location, backups and subsequent sharing. Files have no access controls once downloaded. Reports refuse rather than silently truncate above 1,000 findings or 4 MiB. PDF, signed/immutable report archives, historical versions, and human report publication/review workflows are not implemented. Real PostgreSQL snapshot and concurrency behavior requires deployment validation.

## OpenRouter settings

An administrator can open **AI provider** in the staff portal to save a platform-wide OpenRouter model ID and API key, replace the key, change the model without replacing the key, or remove the key. Employees and clients cannot access these settings. The API key is encrypted with AES-256-GCM using `VEYRA_PROVIDER_SETTINGS_KEY`, stored in PostgreSQL, and never returned by the API; audit events contain the actor and operation, not the key. The model and a key-present/decryptable status are shown to administrators. Saving settings does **not** validate the key with OpenRouter or enable the worker or scanning. The client assistant uses these settings; the disconnected worker prototype does not.

Provide the encryption key securely to every web instance and preserve it with your protected disaster-recovery materials: losing or changing it makes the saved provider key unreadable, and there is no automatic master-key rotation yet. Restore the old master key or replace the provider key after changing it. Restrict database, environment and secret-manager access, use TLS, and deploy MFA and an independently reviewed security baseline before production. The temporary embedded preview uses a temporary encryption key and browser-token fallback and is not appropriate for real provider keys or client data.

## Tool-free web assistant

The chat is available to client accounts in **Agent workspace**, after staff review and activation of an attested engagement. Administrators configure OpenRouter from **AI provider**. Responses are returned as complete messages, not streamed.

A signed-in client can use **Agent workspace → Security assistant** (a conversation interface with recent-message context, suggested prompts and a new-conversation control) for an active attested engagement after explicitly consenting to share conversation text with OpenRouter and its configured model provider. The server reads the administrator's encrypted provider configuration and calls the existing fixed-endpoint OpenRouter broker. No engagement data is automatically included in the prompt; users should not enter credentials or confidential data without authorization. OpenRouter and the selected provider receive the user's messages and recent assistant replies and may retain them under their own policies. Review those policies before use. Responses are untrusted model text, not verified observations or findings, and may be incorrect.

VEYRA does not invoke the CLI agent loop or any tools, contact a target, create findings, or perform scans through this interface. The operator must select a model without built-in browsing or other external actions: model-provider capabilities can vary and are outside this server’s control. Known online variants are rejected, but this denylist is not exhaustive. It is a limited custom web conversation, not the complete CLI agent. Messages remain in the current page only; refreshing, signing out, switching engagements or clearing the conversation discards them. Clearing or switching hides a pending response but cannot recall a request already sent to OpenRouter. Up to six recent messages (truncated if necessary) accompany a new message. The server audits actor, engagement, request ID, model and requested/completed/failed status, without storing the prompt, response or API key. The outbound request only starts after the request audit commits. It requires an authenticated tenant client, active attested engagement, CSRF and explicit consent; requests are limited to 10 per user per 15 minutes. The server rechecks the session and engagement before returning a successful response, but suspension or cancellation cannot recall a provider request already sent. Calls can incur provider charges. Production still needs independent review, operational monitoring and shared proxy-aware rate limiting.

## Agent worker work in progress

The planned deployment uses Docker and OpenRouter. The [worker prototype](agent-worker/README.md) exercises the unchanged CLI loop with tools disabled and a separately mediated provider request. It is **not connected to the portal**, has not been tested in Docker, and cannot scan. No OpenRouter credential is configured by this repository; keep future credentials in server-side secrets, never in browser code or chat.

## Read-only CLI skill suggestions

In Agent workspace, a signed-in client can select an active, attested engagement and enter a short task to get a keyword-based skill suggestion from the existing CLI `loadSkills` and `routeSkill` functions. Skills remain deployment-managed files under the repository's `skills/` directory and are read on demand. The response contains only skill metadata, not the skill body or tool list. This is deterministic routing, **not an agent, model response, scan or tool execution**. It does not contact the target or a provider. The selected skill is not an executable plan or authorization.

The request requires CSRF protection and an engagement in the caller's tenant; an audit event records the actor and matched skill ID, not the task text. Do not put credentials or secrets in the task. The task remains in the browser until cleared or signed out. Restrict who can edit the disk-based skill files and deploy the repository's `src/skills/loader.ts` and `skills/` alongside `web/`; if they or Node's type stripping are unavailable, suggestions fail closed. This endpoint currently has no dedicated per-user rate limit; add one before production exposure.

A regression test imports the actual CLI agent loop in a child process with an inert tool and fully stubbed provider to demonstrate why the direct loop is not yet safe to expose. It verifies that an unplanned tool call currently bypasses the plan callback. No CLI source was modified.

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
