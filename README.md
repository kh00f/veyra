<div align="center">

# VEYRA

### Autonomous AI-Assisted Penetration Testing Platform

<img src="https://media.giphy.com/media/3o7WTCT2q3q3V7Ff0w/giphy.gif" width="180">

<br>

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-6ddba8?style=for-the-badge\&logo=node.js\&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge\&logo=typescript\&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-e07ab0?style=for-the-badge)](LICENSE)
[![Security](https://img.shields.io/badge/Security-Pentesting-6ddba8?style=for-the-badge)](#-security-model)
[![Status](https://img.shields.io/badge/Status-Experimental-e07ab0?style=for-the-badge)](#-roadmap)

<br>

**A CLI-first security agent that runs an agentic loop over scope-enforced pentest tools,
records evidence-backed findings, and refuses anything outside the engagement you declared.**

</div>

---

<div align="center">

<img src="https://media.giphy.com/media/26ufcVAp3AiJJsrIs/giphy.gif" width="700">

</div>

## What is VEYRA?

VEYRA is an **AI-assisted penetration-testing agent** built around controlled security workflows.

System architecture diagrams for the CLI, web portal, authentication, and PostgreSQL schema are in [`docs/system-design/`](docs/system-design/README.md). They include use-case, sequence, class/component, activity, and ER diagrams; standalone SVGs can be imported into Figma.

It combines:

* AI-assisted security reasoning
* Reconnaissance and enumeration
* Security-tool orchestration
* Explicit engagement scope
* Vulnerability knowledge
* Evidence collection
* Finding validation
* Structured reporting
* Authorization-aware execution
* Auditability

Instead of simply asking an LLM:

```text
"What vulnerabilities does this website have?"
```

VEYRA works through an iterative security workflow:

```text
┌──────────────┐
│ Engagement   │
│ + Scope      │
└──────┬───────┘
       │
       ▼
┌──────────────┐
│    VEYRA     │
│    Agent     │
└──────┬───────┘
       │
       ▼
┌───────────────────────────────┐
│ Reason → Plan → Tool → Verify │
│        → Evidence → Finding   │
└──────────────┬────────────────┘
               │
               ▼
        ┌───────────────┐
        │ Final Report  │
        └───────────────┘
```

---

<div align="center">

<img src="https://media.giphy.com/media/iDJOi8TmgXrHKRQuoA/giphy.gif" width="700">

</div>

# ⚡ Quick Start

### Install

```bash
curl -fsSL https://raw.githubusercontent.com/kh00f/veyra/main/install.sh | bash
```

Then:

```bash
veyra
```

### From source

```bash
git clone https://github.com/kh00f/veyra.git
cd veyra

npm install
npm link

veyra doctor
```

### Optional CVE knowledge base

```bash
NVD_API_KEY=<your-key> npx tsx scripts/fetch-cves.ts
```

---

<div align="center">

<img src="https://media.giphy.com/media/xUPOqo6E1XvWXwlCyQ/giphy.gif" width="700">

### `INITIALIZING SECURITY AGENT...`

</div>

# 🧪 Engagement Workflow

VEYRA starts from an explicit engagement rather than an unrestricted target.

```text
┌──────────────────────────────────────────────┐
│ VEYRA :: ENGAGEMENT                          │
├──────────────────────────────────────────────┤
│ Target       example.com                     │
│ Authorization AUTH-2026-001                  │
│                                              │
│ IN SCOPE                                     │
│   *.example.com                              │
│   api.example.com                            │
│                                              │
│ OUT OF SCOPE                                 │
│   payments.example.com                       │
│   third-party providers                      │
└──────────────────────────────────────────────┘
```

The agent then works through:

```text
AUTHORIZATION
      │
      ▼
SCOPE
      │
      ▼
RECON
      │
      ▼
ENUMERATION
      │
      ▼
ANALYSIS
      │
      ▼
VALIDATION
      │
      ▼
EVIDENCE
      │
      ▼
FINDING
      │
      ▼
REPORT
```

---

# 🧠 Agentic Loop

The core VEYRA workflow is:

```text
                    ┌───────────────┐
                    │    START      │
                    └───────┬───────┘
                            │
                            ▼
                    ┌───────────────┐
                    │ Load Scope    │
                    └───────┬───────┘
                            │
                            ▼
                    ┌───────────────┐
                    │    Reason     │
                    └───────┬───────┘
                            │
                            ▼
                    ┌───────────────┐
                    │ Confirm Plan  │
                    └───────┬───────┘
                            │
                            ▼
                    ┌───────────────┐
                    │  Scope Gate   │
                    └───────┬───────┘
                            │
                 ┌──────────┴──────────┐
                 │                     │
              BLOCK                  ALLOW
                 │                     │
                 ▼                     ▼
             ┌───────┐           ┌───────────┐
             │ STOP  │           │ Execute   │
             └───────┘           │ Tool      │
                                 └─────┬─────┘
                                       │
                                       ▼
                                ┌────────────┐
                                │  Evidence  │
                                └──────┬─────┘
                                       │
                                       ▼
                                ┌────────────┐
                                │  Validate  │
                                └──────┬─────┘
                                       │
                                       ▼
                                ┌────────────┐
                                │  Finding   │
                                └──────┬─────┘
                                       │
                                       ▼
                                ┌────────────┐
                                │   Report   │
                                └────────────┘
```

---

<div align="center">

<img src="https://media.giphy.com/media/3oEduQAsYcJKQH2XsI/giphy.gif" width="700">

</div>

# 🛡️ Security Model

VEYRA treats **scope enforcement as a security boundary**, not merely a prompt instruction.

Each engagement can define:

```json
{
  "inScope": [
    "*.example.com",
    "api.example.com"
  ],
  "outOfScope": [
    "payments.example.com",
    "third-party.example.net"
  ],
  "authorizedBy": "Security Team",
  "authorizationRef": "AUTH-2026-001"
}
```

Before an external action is executed, it should pass through the engagement's scope controls.

```text
                 TOOL REQUEST
                      │
                      ▼
              ┌───────────────┐
              │  SCOPE GATE   │
              └───────┬───────┘
                      │
             ┌────────┴────────┐
             │                 │
          IN SCOPE         OUT OF SCOPE
             │                 │
             ▼                 ▼
       ┌───────────┐      ┌───────────┐
       │  EXECUTE  │      │   BLOCK   │
       └───────────┘      └───────────┘
```

---

# 🔎 Reconnaissance

VEYRA can orchestrate security tools available in the environment.

| Tool        | Purpose                                |
| ----------- | -------------------------------------- |
| `subfinder` | Subdomain enumeration                  |
| `httpx`     | HTTP probing                           |
| `nmap`      | Port and service discovery             |
| `nuclei`    | Template-based vulnerability detection |
| `ffuf`      | Content discovery                      |
| `katana`    | Web crawling                           |
| `dirsearch` | Directory enumeration                  |

Example:

```text
TARGET
  │
  ├── subfinder
  │      │
  │      ▼
  │   SUBDOMAINS
  │
  ├── httpx
  │      │
  │      ▼
  │   LIVE HOSTS
  │
  ├── nmap
  │      │
  │      ▼
  │   SERVICES
  │
  └── nuclei
         │
         ▼
      CANDIDATES
```

---

<div align="center">

<img src="https://media.giphy.com/media/3o7TKTDn976sjV9P5K/giphy.gif" width="650">

### `SCANNING...`

</div>

# 🧰 Built-in Tools

### HTTP

```text
http_request
web_fetch
```

### DNS / Network

```text
dns_lookup
```

### Vulnerability Intelligence

```text
lookup_cve
```

### Findings

```text
create_finding
update_finding
```

### Agent Control

```text
confirm_plan
```

### Threat Intelligence

```text
ransomware_monitor
ransomware_search
```

---

# 📚 Security Skills

VEYRA uses modular Markdown-based security skills.

```text
skills/
├── owasp/
│   ├── a01-broken-access-control.md
│   ├── a02-cryptographic-failures.md
│   ├── a03-injection.md
│   ├── a04-insecure-design.md
│   ├── a05-security-misconfiguration.md
│   ├── a06-vulnerable-components.md
│   ├── a07-authentication-failures.md
│   ├── a08-software-integrity.md
│   ├── a09-logging-monitoring.md
│   └── a10-exceptional-conditions.md
│
├── web/
│   ├── idor.md
│   ├── sqli.md
│   └── xss.md
│
├── recon/
│   ├── subdomain-enum.md
│   ├── port-scanning.md
│   └── tech-fingerprinting.md
│
└── threat-intel/
    └── ransomware-monitor.md
```

Skills provide repeatable security methodology for the agent.

---

<div align="center">

<img src="https://media.giphy.com/media/11KzOet1ElBDz2/giphy.gif" width="600">

</div>

# 🧪 Evidence & Findings

VEYRA is designed to produce **evidence-backed findings** instead of simply claiming that a vulnerability exists.

```text
OBSERVATION
     │
     ▼
 EVIDENCE
     │
     ▼
 VALIDATION
     │
     ▼
 SEVERITY
     │
     ▼
 FINDING
     │
     ▼
 REPORT
```

A finding can contain:

```text
Title
Severity
Target
Description
Impact
Evidence
Reproduction
Affected Component
Validation Status
Remediation
```

---

# 📚 CVE Knowledge Base

VEYRA can optionally maintain a local CVE knowledge base.

```bash
NVD_API_KEY=<your-key> npx tsx scripts/fetch-cves.ts
```

The knowledge layer can help correlate discovered technologies and versions with known vulnerabilities.

```text
Technology
     │
     ▼
Version Detection
     │
     ▼
CVE Knowledge Base
     │
     ▼
Relevant CVEs
     │
     ▼
Validation
```

---

# 🤖 Model Providers

VEYRA supports multiple model providers:

```text
openrouter
groq
cerebras
mistral
ollama
openai-compat
```

For example:

```bash
VEYRA_PROVIDER=ollama
```

Or:

```bash
VEYRA_PROVIDER=openrouter
OPENROUTER_API_KEY=<your-key>
OPENROUTER_MODEL=<model>
```

This makes it possible to use either hosted models or local models depending on the deployment.

---

# ⚙️ Configuration

Common environment variables:

```bash
VEYRA_PROVIDER
OPENROUTER_API_KEY
OPENROUTER_MODEL

VEYRA_ENGAGEMENTS_DIR
VEYRA_MAX_STEPS
VEYRA_RPM
VEYRA_USER_AGENT

NVD_API_KEY
```

Example:

```bash
export VEYRA_PROVIDER=ollama
export VEYRA_MAX_STEPS=40
export VEYRA_RPM=30
```

---

# 🖥️ CLI

VEYRA is designed around a CLI-first workflow.

```bash
veyra
```

Diagnostics:

```bash
veyra doctor
```

The CLI provides the main interface for running and inspecting engagements.

---

<div align="center">

<img src="https://media.giphy.com/media/vhsNmFjuN4WDS/giphy.gif" width="700">

### `$ veyra doctor`

</div>

# 🏗️ Architecture

```text
VEYRA
│
├── src/
│   ├── agent/
│   │   └── agent loop
│   │
│   ├── cli/
│   │   └── terminal interface
│   │
│   ├── engagement/
│   │   └── scope + authorization
│   │
│   ├── findings/
│   │   └── vulnerability lifecycle
│   │
│   ├── knowledge/
│   │   └── CVE knowledge
│   │
│   ├── models/
│   │   └── provider abstraction
│   │
│   ├── skills/
│   │   └── security methodology
│   │
│   └── tools/
│       └── pentest integrations
│
├── skills/
├── knowledge/
│   └── cve/
├── scripts/
└── engagements/
```

---

# 🔐 Authorization & Ethics

VEYRA is intended for:

* Authorized penetration tests
* Security research with explicit permission
* University security labs
* CTF environments
* Intentionally vulnerable applications
* Internal security assessments
* Bug bounty programs where the activity is permitted

Do **not** use VEYRA against systems you do not have authorization to test.

```text
AUTHORIZATION
      ↓
SCOPE
      ↓
PLAN
      ↓
SCOPE CHECK
      ↓
EXECUTION
      ↓
EVIDENCE
      ↓
VALIDATION
      ↓
REPORT
```

---

# 🌐 Platform Support

| Platform       | Support    |
| -------------- | ---------- |
| Linux          | ✅          |
| macOS          | ✅          |
| WSL2           | ✅          |
| Windows Native | ⚠️ Partial |

External security binaries must be installed separately when required.

---

# 🧑‍💻 Development

```bash
git clone https://github.com/kh00f/veyra.git
cd veyra

npm install
npm link

veyra doctor
```

Build:

```bash
npm run build
```

---

# 🧩 Design Principles

```text
┌────────────────────────────────────┐
│             VEYRA                  │
├────────────────────────────────────┤
│ Scope before execution             │
│ Evidence before claims             │
│ Validation before reporting        │
│ Tools before hallucination         │
│ Authorization before testing       │
│ Auditability throughout            │
└────────────────────────────────────┘
```

VEYRA is not intended to be an unrestricted autonomous hacker.

The goal is an agent that can **reason about a penetration test while remaining constrained by the engagement itself.**

---

# 🗺️ Roadmap

### Current

* [x] Agentic security loop
* [x] CLI interface
* [x] Scope-aware engagements
* [x] Tool calling
* [x] Security skills
* [x] Structured findings
* [x] CVE knowledge layer
* [x] Multiple model providers

### Next

* [ ] Better finding validation
* [ ] More web security skills
* [ ] Improved evidence correlation
* [ ] Better report generation
* [ ] Engagement replay
* [ ] More reconnaissance integrations
* [ ] Advanced authorization policies
* [ ] Local model optimization
* [ ] Web dashboard
* [ ] Multi-agent workflows

---

<div align="center">

<img src="https://media.giphy.com/media/ND6xkVPaj8tHO/giphy.gif" width="500">

<br>

### `BUILDING THE SECURITY AGENT`

</div>

# 🤝 Contributing

Contributions are welcome.

```bash
git checkout -b feature/my-feature

npm install

# make your changes

git add .
git commit -m "feat: add my feature"

git push origin my-feature
```

Then open a pull request.

For security issues, avoid publicly disclosing sensitive vulnerabilities before they can be addressed.

---

# 📖 Attribution

VEYRA's project structure and parts of its interface/Markdown skill-loading approach were inspired by:

**[SAM](https://github.com/richhabits/sam)**

VEYRA is an independent project and is **not affiliated with or endorsed by** the original project.

---

# 📜 License

MIT License.

See [`LICENSE`](LICENSE).

---

<div align="center">

<img src="https://media.giphy.com/media/5RmzKJ46wSCCA/giphy.gif" width="600">

<br><br>

### VEYRA

`AI-assisted penetration testing · scope enforced · evidence bound`

<br>

<img src="https://img.shields.io/badge/VEYRA-SCOPE--ENFORCED-6ddba8?style=for-the-badge">
<img src="https://img.shields.io/badge/AI-SECURITY--AGENT-e07ab0?style=for-the-badge">
<img src="https://img.shields.io/badge/EVIDENCE-BOUND-6ddba8?style=for-the-badge">

<br><br>

**Built for authorized security research.**

</div>
