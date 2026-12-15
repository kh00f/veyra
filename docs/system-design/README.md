# VEYRA System Design

> **Purpose:** architecture-level design diagrams for the repository's current CLI and web portal, with the database/security boundaries made explicit. This is a model of the code as implemented, not a roadmap promise.
>
> **Important current limits:** the portal does not execute agent tools or start scans. Its assistant is tool-free. Local CLI use is a separate path with per-action user confirmation and local scope checks. The database contains `agent_sessions` and `plan_approvals` schema shapes, but those tables are not an enabled web execution mechanism. The browser experience, server APIs, and local CLI are separate runtime processes.

## Diagram files

Each SVG is a standalone vector board that can be imported into Figma, then ungrouped and restyled. The Mermaid source diagrams below are the editable text source of truth.

- [Use-case diagram](use-case.svg)
- [Sequence diagram — client password-reset flow](sequence-password-reset.svg)
- [Class / component diagram](class-architecture.svg)
- [Activity diagram — client portal flow](activity-client-portal.svg)
- [Database ER diagram](database-erd.svg)

## 1. Use-case diagram

```mermaid
flowchart LR
  client([Client])
  owner([Owner / Admin])
  staff([Employee / Reviewer])
  operator([Local CLI Operator])
  provider([LLM Provider])
  postgres[(PostgreSQL)]

  subgraph web[VEYRA Web Portal]
    login((Sign in / sign out))
    change((Change temporary or reset password))
    request((Request password-reset help))
    engage((Submit an attested engagement))
    assistant((Use tool-free assistant))
    ownkey((Configure or disconnect own provider key))
    download((Export own CLI package))
    reset((Require client password change))
    manage((Provision / suspend accounts))
    review((Review scopes, plans and leads))
    report((Read findings and reports))
  end

  subgraph cli[VEYRA Local CLI]
    setup((Configure local provider))
    scope((Create / select local engagement))
    run((Run approved local tool actions))
    record((Record and update findings))
  end

  client --> login
  client --> change
  client --> request
  client --> engage
  client --> assistant
  client --> ownkey
  client --> download
  client --> report
  owner --> login
  owner --> reset
  owner --> manage
  owner --> review
  owner --> report
  staff --> login
  staff --> review
  staff --> report
  operator --> setup
  operator --> scope
  operator --> run
  operator --> record
  assistant --> provider
  setup --> provider
  login --> postgres
  engage --> postgres
  review --> postgres
  report --> postgres
  reset --> postgres
  manage --> postgres
  download --> postgres
  run -. local files / APIs .-> postgres
```

## 2. Sequence diagram — client password-reset flow

```mermaid
sequenceDiagram
  autonumber
  actor Client
  participant Portal as Client Portal
  participant API as Web API / Auth
  participant DB as Operations PostgreSQL
  actor Admin as Owner / Admin

  Client->>Portal: Request password-reset help
  Portal->>API: POST /api/client/password-reset-request (CSRF)
  API->>DB: Set users.password_reset_requested_at if empty
  API->>DB: Append password_reset.requested event
  API-->>Portal: Request timestamp
  Portal-->>Client: Show request sent
  Admin->>Portal: Open client account seats
  Portal->>API: GET client seats
  API->>DB: Read reset-request timestamp
  DB-->>API: Client seat + timestamp
  API-->>Portal: Seat list shows pending request
  Admin->>Portal: Choose Reset password (no password entered)
  Portal->>API: POST /users/{id}/password-reset (CSRF)
  API->>DB: Lock active client row
  API->>DB: Set must_change_password = true
  API->>DB: Revoke all active web_sessions
  API->>DB: Clear request timestamp + append audit event
  API-->>Portal: Reset required
  Note over Client,API: Existing client sessions now fail authentication.
  Client->>Portal: Sign in using the existing password
  Portal->>API: POST /api/auth/login
  API->>DB: Verify existing hash, then create new session
  DB-->>API: must_change_password = true
  API-->>Portal: Login accepted, password change required
  Portal-->>Client: Show mandatory change-password screen
  Client->>Portal: Submit current + new password
  Portal->>API: POST /api/auth/change-password (CSRF)
  API->>DB: Replace password hash, clear must_change_password
  API->>DB: Revoke session, append auth.password_change event
  API-->>Portal: Password changed, session cleared
  Client->>Portal: Sign in with new password
  Portal->>API: POST /api/auth/login
  API-->>Portal: Normal authenticated session
```

## 3. Class / component diagram

```mermaid
classDiagram
  direction LR
  class CLI {
    +shell()
    +run()
    +doctor()
  }
  class AgentLoop {
    +runAgent(engagement, task, onPlan)
    +requestPerActionApproval(plan)
  }
  class ProviderRouter {
    +complete(messages, tools)
    +selectProvider()
  }
  class ToolRegistry {
    +register(tool)
    +getTool(name)
    +allTools()
  }
  class ScopeGuard {
    +checkScope(engagement, target)
  }
  class FindingsStore {
    +createFinding()
    +updateFinding()
    +listFindings()
  }
  class LocalAudit {
    +writeAudit(event)
  }
  class PortalServer {
    +serveStaticAssets()
    +routeApiRequest()
  }
  class PlatformAPI {
    +authenticateSession()
    +enforceRoleAndCSRF()
    +handleClientAndStaffRoutes()
  }
  class TenantRepository {
    +withTenantContext()
    +readEngagementsAndFindings()
    +writeClientRequests()
  }
  class OpsStore {
    +transaction(work)
    +appendPlatformEvent()
  }
  class PasswordService {
    +verifyPassword()
    +hashPassword()
    +revokeSessions()
  }
  class ClientProviderService {
    +encryptAndBindKey()
    +brokerToolFreeChat()
    +buildClientCliArchive()
  }
  class Tenant
  class User
  class Credential
  class WebSession
  class Engagement
  class Finding
  class AuditEvent
  class ProviderSetting

  CLI --> AgentLoop : local interactive session
  AgentLoop --> ProviderRouter : model messages / tool calls
  AgentLoop --> ToolRegistry : select tool
  AgentLoop --> ScopeGuard : check declared target
  AgentLoop --> FindingsStore : persist local findings
  AgentLoop --> LocalAudit : append local audit
  PortalServer --> PlatformAPI : HTTP API
  PlatformAPI --> TenantRepository : client data
  PlatformAPI --> OpsStore : auth / admin / audit
  PlatformAPI --> PasswordService : sign-in / password reset
  PlatformAPI --> ClientProviderService : chat / export
  ClientProviderService --> ProviderRouter : tool-free completion
  Tenant "1" --> "0..*" User : contains client seats
  User "1" --> "1" Credential : authenticates via
  User "1" --> "0..*" WebSession : opens
  User "1" --> "0..*" Engagement : submits
  Engagement "1" --> "0..*" Finding : records
  Engagement "1" --> "0..*" AuditEvent : has
  User "1" --> "0..1" ProviderSetting : configures
```

## 4. Activity diagram — client portal flow

```mermaid
flowchart TD
  start([Open portal]) --> credentials[Enter email and password]
  credentials --> login[POST login, verify password and account status]
  login --> valid{Credentials and account valid?}
  valid -- No --> rejected[Show generic sign-in error]
  rejected --> credentials
  valid -- Yes --> mustChange{must_change_password?}
  mustChange -- Yes --> force[Require current and new password]
  force --> change[Verify current password, replace hash]
  change --> clear[Clear change-required flag and revoke session]
  clear --> credentials
  mustChange -- No --> clientRole{Role?}
  clientRole -- Client --> clientHome[Client workspace]
  clientHome --> work{Choose action}
  work -- Engagement --> submit[Submit scope + attestation]
  submit --> wait[Wait for staff review]
  work -- Assistant --> chat[Tool-free provider chat with consent]
  work -- Provider --> key[Configure / disconnect personal key]
  work -- Reset help --> resetRequest[Submit reset request]
  resetRequest --> requestQueued[Request timestamp visible to admin on seat]
  work -- CLI package --> export[Re-enter password + acknowledge key export]
  export --> archive[Download client-owned provider package]
  clientRole -- Employee / Admin --> staffHome[Operations workspace]
  staffHome --> adminChoice{Admin action}
  adminChoice -- Reset client --> reset[Require next-login change, revoke all sessions]
  adminChoice -- Provision / suspend --> account[Manage users and organizations]
  adminChoice -- Review --> reviews[Review engagement / plan / lead records]
  staffHome --> reports[Read findings and reports]
  requestQueued --> adminChoice
  reset --> credentials
  finish([End])
  wait --> finish
  chat --> finish
  key --> finish
  archive --> finish
  account --> finish
  reviews --> finish
  reports --> finish
```

## 5. Database ER diagram

```mermaid
erDiagram
  TENANTS ||--o{ USERS : contains
  USERS ||--|| WEB_CREDENTIALS : authenticates
  USERS ||--o{ WEB_SESSIONS : owns
  USERS ||--o| CLIENT_PROVIDER_SETTINGS : configures
  USERS ||--o{ ENGAGEMENTS : submits
  TENANTS ||--o{ ENGAGEMENTS : scopes
  ENGAGEMENTS ||--o{ FINDINGS : records
  FINDINGS ||--o{ FINDING_HISTORY : transitions
  ENGAGEMENTS ||--o{ AUDIT_EVENTS : audits
  TENANTS ||--o{ MANUAL_PLAN_REQUESTS : contains
  ENGAGEMENTS ||--o{ MANUAL_PLAN_REQUESTS : receives
  USERS ||--o{ MANUAL_PLAN_REQUESTS : requests
  MANUAL_PLAN_REQUESTS ||--o| MANUAL_PLAN_DECISIONS : reviewed_as
  TENANTS ||--o{ STRUCTURED_PLAN_REQUESTS : contains
  ENGAGEMENTS ||--o{ STRUCTURED_PLAN_REQUESTS : receives
  USERS ||--o{ STRUCTURED_PLAN_REQUESTS : requests
  STRUCTURED_PLAN_REQUESTS ||--o| STRUCTURED_PLAN_DECISIONS : decided_as
  STRUCTURED_PLAN_REQUESTS ||--o| STRUCTURED_PLAN_REVOCATIONS : may_revoke
  USERS ||--o{ PLATFORM_EVENTS : acts
  TENANTS ||--o{ PLATFORM_EVENTS : scopes
  TENANTS ||--o{ AGENT_SESSIONS : owns_shape_only
  ENGAGEMENTS ||--o{ AGENT_SESSIONS : has_shape_only
  AGENT_SESSIONS ||--o{ PLAN_APPROVALS : has_shape_only

  TENANTS {
    uuid id PK
    text name
    text status
    bigint review_revision
  }
  USERS {
    uuid id PK
    uuid tenant_id FK
    text email
    text role
    text status
    timestamptz password_reset_requested_at
  }
  WEB_CREDENTIALS {
    uuid user_id PK,FK
    text password_hash
    boolean must_change_password
  }
  WEB_SESSIONS {
    text token_hash PK
    text csrf_hash
    uuid user_id FK
    timestamptz expires_at
    timestamptz revoked_at
  }
  ENGAGEMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid created_by_user_id FK
    text target
    text status
    boolean authorization_attestation
    bigint review_revision
  }
  FINDINGS {
    uuid id PK
    uuid tenant_id FK
    uuid engagement_id FK
    text title
    text state
    text severity
  }
  FINDING_HISTORY {
    uuid id PK
    uuid tenant_id FK
    uuid finding_id FK
    text state
    timestamptz at
  }
  AUDIT_EVENTS {
    uuid id PK
    uuid tenant_id FK
    uuid engagement_id FK
    text kind
    jsonb data
  }
  PLATFORM_EVENTS {
    uuid id PK
    uuid actor_user_id FK
    uuid tenant_id FK
    text action
    uuid subject_id
    jsonb data
  }
  CLIENT_PROVIDER_SETTINGS {
    uuid user_id PK,FK
    uuid tenant_id FK
    text provider
    text model
    text key_envelope
    text ownership
    uuid revision
  }
  MANUAL_PLAN_REQUESTS {
    uuid id PK
    uuid tenant_id FK
    uuid engagement_id FK
    uuid requested_by_user_id FK
    text intent
    jsonb scope_snapshot
    timestamptz expires_at
  }
  MANUAL_PLAN_DECISIONS {
    uuid id PK
    uuid request_id FK
    uuid reviewer_user_id FK
    text decision
    text reason
  }
  STRUCTURED_PLAN_REQUESTS {
    uuid id PK
    uuid tenant_id FK
    uuid engagement_id FK
    uuid requested_by_user_id FK
    jsonb action_snapshot
    jsonb scope_snapshot
    text plan_digest
    timestamptz expires_at
  }
  STRUCTURED_PLAN_DECISIONS {
    uuid id PK
    uuid request_id FK
    uuid reviewer_user_id FK
    text decision
  }
  STRUCTURED_PLAN_REVOCATIONS {
    uuid id PK
    uuid request_id FK
    uuid reviewer_user_id FK
    text reason
  }
  AGENT_SESSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid engagement_id FK
    text status
  }
  PLAN_APPROVALS {
    uuid id PK
    uuid tenant_id FK
    uuid agent_session_id FK
    text status
    timestamptz expires_at
  }
  LEADS {
    uuid id PK
    text company_name
    text contact_email
    text status
  }
  PROVIDER_SETTINGS {
    boolean singleton PK
    text model
    text key_envelope
  }
```

### Trust boundaries / interpretation notes

- `veyra_ops_runtime` is a server-only `BYPASSRLS` role with narrow grants. `veyra_runtime` is the tenant-scoped role; RLS is defense in depth, not authentication.
- Passwords are stored as scrypt hashes, session tokens as hashes, and provider credentials in authenticated encrypted envelopes. The client reset request is represented by `users.password_reset_requested_at`; no separate reset token or email workflow exists.
- `platform_events`, engagement `audit_events`, and `finding_history` are append-only at the application/database trigger boundary. Database owners/superusers remain privileged.
- `LEADS` and singleton `PROVIDER_SETTINGS` are platform-level records, not tenant-scoped client data.
- Plan requests and decisions are review/preparation records only. `AGENT_SESSIONS` and `PLAN_APPROVALS` are schema shapes and are not currently wired to web execution.
- Use-case and activity diagrams intentionally distinguish client web assistant behavior from the standalone local CLI.
