# Tool-boundary lab — offline, non-executable

This is a safety experiment, **not an execution boundary**. Nothing in this lab is imported by the web server, CLI, or a worker. It cannot invoke any tool, make a network request, store or verify an approval, write an audit event, reserve an action, or start an agent. A successful result is a statement about caller-supplied fixtures only; it is never permission to execute. The manual plan reviews in the portal are separate discussion records and must not be used as execution approvals.

## Candidate and actual CLI behavior

The lab uses the existing CLI `http_request` as a *candidate for future review*, not an enabled tool or adapter. Its simulated schema is an explicit URL and `GET` or `HEAD` only; no headers, body or extra inputs. The shared review-consistency policy accepts only a deliberately narrow HTTPS DNS URL and explicit DNS scope; out-of-scope patterns take precedence. Unsupported legitimate inputs fail closed. The lab creates a deterministic review snapshot and simulates checks for exact tenant, engagement, session, action and scope; an active, distinct staff reviewer; expiration, a caller-supplied used-index fixture, and a simulated audit outcome. It performs no DNS resolution.

A separate test imports the **actual, unmodified CLI tool** in a child process with `fetch` replaced before import. It checks scope and audit ordering, manual redirects, and the actual tool's acceptance of POST, headers and body. It makes no network requests. Node versions lacking `--experimental-strip-types` skip this contract test; use a current Node 22 release or later to run it. `safe: true` in the CLI is **not** a safety or approval guarantee: even GET/HEAD may change state, DNS can resolve to restricted addresses, and the tool accepts methods and inputs outside the lab's subset.

The CLI reads an entire response with `res.text()` before truncating output, follows DNS using the host environment, and has no enforceable network isolation. Manual redirects alone do not solve DNS rebinding, private addresses, proxy behavior or egress policy. Its synchronous audit callback is not a durable transactional audit boundary. Other CLI tools may access the network, spawn processes, write local files, or expand targets in ways that cannot be inferred from `safe` and `scopeRequired`. None are enabled by this work.

## Web-only agent registry interception experiment

`lib/deny-agent-tools.mjs` is a disconnected deny-all Node module-hook experiment. In a fresh child process, installed before importing CLI code, it substitutes an empty registry for the unchanged CLI loop. Tests run the actual loop against a fully stubbed provider: tool calls are rejected both directly and after an accepted `confirm_plan` callback; attempted registrations and query-string registry imports are rejected too. No provider or target is contacted. The experiment requires Node versions with `module.registerHooks` (Node 22.15 or newer); the test skips on older supported Node versions.

**This is not a sandbox and must not be used to enable the agent.** The hook does not constrain direct imports, other registry paths, filesystem access, network access, subprocesses or native code. A separate test demonstrates that a reference to a registry loaded before the hook remains usable. Startup order and an empty catalogue alone do not establish security. No portal code imports this hook, no tool is enabled, and no human review becomes execution authorization. External isolation and an enforceable action-bound adapter remain necessary.

## What the fixture checks do not establish

- The fixture's approval, identities, tenant state, clock, audit outcome and used action indexes are supplied by the caller. There is no authentication, durable audit, atomic reservation, revocation, concurrency or crash handling. The simulation does not consume actions and has no replay protection.
- The experiment checks current scope and action consistency, but does not bind all engagement authorization metadata or defend against a state change between a check and a side effect.
- A passing fixture result is not a security guarantee, human approval, audit record, executable handle or capability. The digest is unkeyed and can be computed by anyone.
- There is no containment of DNS, redirects, egress, response size, subprocesses, storage, credentials, or tenant workers. No actual adapter or engine integration exists.

## Before considering an executable adapter

1. Complete and independently validate a persisted, authenticated execution-approval lifecycle bound to the exact versioned plan, actual session and all relevant engagement/authorization metadata. Neither the free-text manual review nor the structured preparation record is execution authorization.
2. Build an explicit server-owned adapter boundary with strict argument and destination validation, real durable pre-effect audit, fail-closed checks, and atomic claim/revocation semantics. Handle crashes, duplicate delivery and time-of-check/time-of-use races. The CLI's direct tool path cannot be used as a substitute.
3. Independently enforce network and process containment at the actual side-effect boundary, including DNS, IPv4/IPv6, redirects, private/metadata addresses, proxy/environment settings, resource/output limits and tenant isolation. Test adversarially in an isolated sandbox.
4. Validate reuse of the unchanged CLI engine/tool against that boundary and obtain independent security review. If enforcement cannot be demonstrated, leave web execution disabled.
