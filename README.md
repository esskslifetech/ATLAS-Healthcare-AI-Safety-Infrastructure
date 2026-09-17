# 🏥 **Project ATLAS** — *AI Clinical Decision Engine*

### The safety infrastructure healthcare AI has been missing — consent, audit, and identity — as open, plug-and-play tools.

---

## ✅ Features Implemented

### **Core Infrastructure**
- [x] **Multi-agent coordination** with circuit breakers and handoffs
- [x] **Cryptographic audit trails** using SHA-256 hash chains
- [x] **HIPAA consent management** with runtime enforcement
- [x] **FHIR R4 integration** with SMART on FHIR authentication
- [x] **MCP servers** for audit and consent capabilities

### **AI & Clinical Reasoning**
- [x] **GPT-4 Turbo integration** for clinical triage
- [x] **Rule-based fallback engine** for safety
- [x] **ICD-10 mapping** and differential diagnoses
- [x] **Vital signs analysis** and red flag detection
- [x] **Medication interaction checking**

### **Standards & Protocols**
- [x] **MCP (Model Context Protocol)** - Anthropic standard
- [x] **A2A Protocol** with SHARP Extension Specs
- [x] **FHIR R4** healthcare data exchange
- [x] **SMART on FHIR** OAuth2 authentication
- [x] **HIPAA compliance** with 7-year audit retention

### **Safety & Security**
- [x] **Tamper-evident logging** with hash chain verification
- [x] **Consent-first design** with scope enforcement
- [x] **Type safety** across all components
- [x] **Comprehensive testing** (6 suites · 39 tests: audit hash-chain, consent lifecycle, triage rules, A2A handoffs, SHARP tokens)
- [x] **Error handling** and circuit breakers

---

## 🚀 Quick Start (5 Minutes)

> **Requires Node.js ≥ 20** (verified on Node 20.20) and npm ≥ 10.

### 1. Clone and Install
```bash
git clone https://github.com/esskslifetech/ATLAS-Healthcare-AI-Safety-Infrastructure
cd ATLAS-Healthcare-AI-Safety-Infrastructure
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Optional: add an OpenAI API key to enable GPT-4 triage.
# Without one, ATLAS automatically uses its rule-based fallback engine.
export OPENAI_API_KEY="sk-your-key-here"
```

### 3. Run the Demo
```bash
npm run demo
```

**Expected Output:** Complete "Maria's Monday" chest pain scenario with consent verification, triage, care coordination, and audit trail verification — triage EMERGENT/ED, audit chain VALID, HIPAA COMPLIANT, exit code 0.

> **Note:** Without an `OPENAI_API_KEY`, triage uses the built-in rule-based engine (still EMERGENT/ED for this scenario). Without SMART credentials, the identity step honestly reports `DEMO_FALLBACK`. The demo talks to the public `hapi.fhir.org` sandbox, which rejects writes and 404s on unknown demo patient IDs — the output reports this truthfully.

### 4. Run the API Server
```bash
npm run api
```

**Expected:** `🏥 ATLAS Verifiable Healthcare AI API running on port 3000`. Open [http://localhost:3000/](http://localhost:3000/) in a browser for the interactive dashboard (live health/audit status, triage form, hash-chain viewer). API clients hitting `GET /` with `Accept: application/json` receive the endpoint docs as JSON instead. Full endpoint list in the **API Reference** section below.

### 5. Run Tests
```bash
npm test
```

**Expected:** All 39 tests pass (6 suites) covering audit hash-chain integrity and tamper detection, the consent lifecycle (grant, scope denial, revocation, expiration), rule-based triage classification, A2A message delivery and handoff lifecycle, SHARP propagation tokens, and the AI-core rule-based fallback.

### All commands at a glance

| Script | What it does |
|---|---|
| `npm run build` | Compile all 11 packages + root via the `tsc -b` project graph |
| `npm run demo` | "Maria's Monday" end-to-end scenario (consent → triage → coordination → audit) |
| `npm run api` | Start the REST API + interactive dashboard on `:3000` |
| `npm run dev` | Build, then print the system status manifest |
| `npm test` | Jest suites (39 tests) |
| `npm run lint` | Typed ESLint over `src/` |

---

## 📺 Demo Video

**[🎥 Watch 5-Minute Demo Video](https://your-demo-video-link-here)**

*Shows complete end-to-end workflow:*
- Patient input → AI triage → Consent check → FHIR fetch → Care routing → Audit verification
- MCP servers in action (audit + consent)
- Technical explanation of architecture choices

---

## 🩺 What It Actually Does

A patient types: *"I have chest pain and my left arm is numb."*

ATLAS handles the entire clinical decision workflow:

```
1. 🤖  Triage classifies EMERGENT urgency (GPT-4 when an API key is configured,
       otherwise the built-in rule-based clinical engine)
2. 🛡️  Verifies patient consent before accessing any medical history
3. 📋  Queries the live FHIR server for the patient record
4. 🏥  Routes to the nearest ED with specialist recommendations
5. 🔐  Every step is logged in a cryptographically-signed, tamper-proof audit trail
```

**Triage decisions complete in under 3 seconds; the full end-to-end demo (including live FHIR network calls) finishes in about 30 seconds. All via standard open protocols anyone can plug into.**

This is not a prototype of an idea. Every step above maps to real, working code.

---

## ✨ Core Capabilities

### 🧠 Generative AI Triage (`atlas-ai-core`)
- Uses **OpenAI GPT-4 Turbo** for deep clinical reasoning over unstructured symptom narratives.
- Automatically enriches AI context with live patient data via SHARP-authenticated FHIR queries.
- Structured JSON output with urgency classification, differential diagnoses, and actionable recommendations.
- Rule-based fallback engine ensures safety even when the LLM is unavailable.

### 🔬 Dedicated Triage Agent (`atlas-agent-triage`)
- Standalone clinical engine with ICD-10 mapped differential diagnoses.
- Vital-sign threshold analysis (O₂ saturation, blood pressure, heart rate, temperature, respiratory rate).
- Red flag identification and contraindication checking against patient medications and allergies.
- Configurable care pathway routing: **ED → Urgent Care → Primary Care → Telehealth**.

### 🔐 SMART on FHIR Identity (`atlas-tool-identity`)
- Full **OAuth2 + SMART on FHIR** client — Authorization Code, Client Credentials, and Token Refresh flows.
- **PKCE support** (SHA-256 code challenge) for public client security.
- Auto-discovery of `.well-known/smart-configuration` with TTL-aware caching.
- Compatible with Epic, Cerner, Azure Health Data Services, and any SMART-compliant EHR.

### 🔒 Cryptographic Audit MCP (`atlas-mcp-audit`)
- **SHA-256 hash chains** — every event is cryptographically linked to the previous one.
- Tamper-evident audit log with `verify_audit_trail` integrity checks.
- Exposed as a standard **MCP server** — any platform agent can log and query events via `log_audit_event` and `query_audit_events`.

### 🛡️ Patient Consent MCP (`atlas-mcp-consent`)
- HIPAA-scoped consent management (Treatment, Research, Data Sharing, Emergency).
- Full consent lifecycle: request, check, revoke, and audit.
- Exposed as a standard **MCP server** for plug-and-play use across the ecosystem.

### 📡 A2A Protocol & SHARP Context (`atlas-a2a-protocol`)
- Typed **Agent-to-Agent message bus** (REQUEST, RESPONSE, NOTIFICATION, HANDOFF).
- Full handoff lifecycle: PENDING → ACCEPTED → IN_PROGRESS → COMPLETED / FAILED / TIMEOUT.
- **SHARP Extension Specs** — cryptographic propagation tokens carry patient context securely across agent boundaries.
- Agent capability discovery by type, capability, or FHIR resource type.

### 🌐 FHIR R4 Integration (`atlas-std-fhir`)
- Native FHIR R4 client for Patient, Observation, MedicationRequest, Condition, Encounter, and Bundle resources.
- Integrated with SHARP token authentication for secure cross-agent data access.

---

## 🏗️ System Architecture

```text
┌───────────────────────────────────────────────────────────────────────┐
│                           PROJECT ATLAS                               │
│                                                                       │
│  ┌─────────────────────────────────────────────────────────────────┐  │
│  │              IDENTITY LAYER (atlas-tool-identity)               │  │
│  │         SMART on FHIR · OAuth2 · PKCE · Token Lifecycle         │  │
│  └──────────────────────────────┬──────────────────────────────────┘  │
│                                 │                                     │
│  ┌──────────────────────────────▼──────────────────────────────────┐  │
│  │          CARE COORDINATOR (atlas-agent-coordinator)             │  │
│  │        A2A Message Bus · SHARP Context Propagation              │  │
│  └─────────┬──────────────┬──────────────┬───────────┬─────────────┘  │
│            │              │              │           │                 │
│  ┌─────────▼──────┐ ┌─────▼──────┐ ┌────▼────┐ ┌───▼─────────┐      │
│  │ AI Triage Agent│ │Triage Agent│ │  Proxy  │ │   Referral  │      │
│  │ (GPT-4 Turbo)  │ │ (Rule-Based│ │  Agent  │ │    Agent    │      │
│  │ atlas-ai-core  │ │   ICD-10)  │ │         │ │             │      │
│  └────────────────┘ └────────────┘ └─────────┘ └─────────────┘      │
│                                                                       │
│  ┌─────────────────────────────────────────────────────────────────┐  │
│  │                  MCP SUPERPOWERS (Tools)                        │  │
│  │  ┌───────────────────────┐   ┌──────────────────────────────┐   │  │
│  │  │   atlas-mcp-consent   │   │      atlas-mcp-audit         │   │  │
│  │  │   HIPAA Consent Mgmt  │   │   SHA-256 Hash Chain Audit   │   │  │
│  │  └───────────────────────┘   └──────────────────────────────┘   │  │
│  └─────────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────┘
```

---

## 📦 Package Overview

> Each package below is fully implemented and exercised by the demo and test suites. Click the proof link to see the core logic. Features that depend on external services (SMART token issuance, FHIR writes) require real credentials/endpoints — otherwise they fail closed and report their fallback state honestly.

| Package | Role | Proof |
|---|---|---|
| `atlas-ai-core` | GPT-4 Turbo AI triage + structured output | [`AITriageAgent.analyzeSymptoms()`](packages/atlas-ai-core/src/index.ts) |
| `atlas-agent-coordinator` | SHARP-wired workflow orchestrator | [`callAgent()`](packages/atlas-agent-coordinator/src/care-coordinator.ts) |
| `atlas-agent-triage` | Rule-based clinical engine (ICD-10, vitals, red flags) | [`TriageEngine.assessUrgency()`](packages/atlas-agent-triage/src/triage-agent.ts) |
| `atlas-agent-proxy` | Patient-facing communication layer | [`PatientProxyAgent.processMessage()`](packages/atlas-agent-proxy/src/patient-proxy.ts) |
| `atlas-mcp-audit` | MCP server — SHA-256 cryptographic audit trail | [`server.ts`](packages/atlas-mcp-audit/src/server.ts) |
| `atlas-mcp-consent` | MCP server — HIPAA-scoped consent management | [`server.ts`](packages/atlas-mcp-consent/src/server.ts) |
| `atlas-tool-identity` | SMART on FHIR OAuth2 identity bridge + PKCE | [`IdentityBridge.exchangeCodeForToken()`](packages/atlas-tool-identity/src/identity-bridge.ts) |
| `atlas-a2a-protocol` | A2A message bus + SHARP Extension Specs | [`A2AProtocolManager.initiateHandoff()`](packages/atlas-a2a-protocol/src/index.ts) |
| `atlas-std-fhir` | FHIR R4 client (Patient, Observation, Meds, Conditions) | [`client.ts`](packages/atlas-std-fhir/src/client.ts) |
| `atlas-tool-audit` | Core audit logger with hash-chain integrity | [`audit-logger.ts`](packages/atlas-tool-audit/src/audit-logger.ts) |
| `atlas-tool-consent` | Core consent engine logic | [`consent-engine.ts`](packages/atlas-tool-consent/src/consent-engine.ts) |

---

## 🖥️ API Reference

Start the server with `npm run api` (default port 3000, configurable via `PORT`).
Every response carries a correlation ID (`x-request-id`); errors return a structured
envelope (`{ success: false, requestId, code, error }`). Rate limit: 20 req / 60 s per client.

| Endpoint | Method | Description |
|---|---|---|
| `/` | GET | Interactive dashboard (browsers) / endpoint docs JSON (`Accept: application/json`) |
| `/health` | GET | Liveness, uptime, memory, audit summary (event count, chain state, latest hash) |
| `/ready` | GET | Readiness check with full audit-chain validation |
| `/triage/preview` | POST | Side-effect-free triage — no audit events written |
| `/triage` | POST | Triage + SHA-256-chained audit event |
| `/audit?limit=20` | GET | Privacy-aware audit summary (max 100) |
| `/audit/validate` | GET | Full hash-chain validation (`valid`, `totalEvents`) |

Triage request body (all endpoints validate strictly and reject malformed input):

```json
{
  "patientId": "maria-1",
  "symptoms": ["crushing chest pain radiating to left arm", "sweating", "nausea"],
  "patientContext": {
    "age": 41,
    "vitals": { "bp": "140/90", "hr": 110, "tempC": 37.2, "oxygenSaturation": 95 },
    "pregnancy": false,
    "immunocompromised": false,
    "symptomDurationHours": 2
  },
  "consent": { "provided": true, "scope": "TRIAGE" }
}
```

Example:

```bash
curl -X POST http://localhost:3000/triage/preview \
  -H 'Content-Type: application/json' \
  -d '{"patientId":"maria-1","symptoms":["chest pain","sweating"],"patientContext":{"age":41}}'
# → { "triage": { "urgency": "EMERGENT", "pathway": "ED", "confidence": 0.89, ... } }
```

---

## 🧩 MCP Servers

The MCP servers expose audit and consent capabilities to any MCP-compatible agent
platform (Claude Desktop, etc.) over stdio JSON-RPC:

```bash
# Audit MCP server — tools: log_audit_event, query_audit_events,
#                          verify_audit_trail, get_audit_statistics
node packages/atlas-mcp-audit/dist/server.js

# Consent MCP server — tools: request_consent, check_consent,
#                              revoke_consent, get_consent_history
node packages/atlas-mcp-consent/dist/server.js
```

Client configuration example (after `npm run build`):

```json
{
  "mcpServers": {
    "atlas-audit":   { "command": "node", "args": ["<repo>/packages/atlas-mcp-audit/dist/server.js"] },
    "atlas-consent": { "command": "node", "args": ["<repo>/packages/atlas-mcp-consent/dist/server.js"] }
  }
}
```

---

## ⚙️ Configuration

All settings are optional — see [`.env.example`](.env.example) for the full annotated list
(loaded via dotenv by `npm run api` / `npm run demo`). The essentials:

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | *(unset)* | Enables GPT-4 triage; unset → deterministic rule-based engine |
| `FHIR_BASE_URL` | `https://hapi.fhir.org/baseR4` | FHIR R4 server endpoint |
| `FHIR_TOKEN` | *(unset)* | Bearer token for authenticated FHIR servers |
| `SHARP_SESSION_SECRET` | dev default | HMAC secret for SHARP propagation tokens — set in production |
| `PORT` | `3000` | API server port |
| `ATLAS_FRAME_OPTION` | *(unset)* | `DENY`/`SAMEORIGIN` to restrict iframe embedding of the dashboard |
| `ATLAS_REQUIRE_EXPLICIT_CONSENT` | *(unset)* | `true` → `/triage` requires `consent.provided` |

---

## 🎯 Agents Assemble

ATLAS addresses the **"Healthcare AI Endgame"** head-on:

| Requirement | Implementation |
|---|---|
| **Generative AI** | GPT-4 Turbo clinical reasoning via `atlas-ai-core`, with a deterministic rule-based fallback when no API key is configured |
| **MCP Superpowers** | Two production-quality MCP servers (audit + consent) |
| **A2A Standards** | Full A2A message bus with typed handoffs and SHARP context propagation |
| **FHIR Integration** | FHIR R4 client + SMART on FHIR OAuth2 authentication |
| **SHARP Extension Specs** | Complete implementation in `atlas-a2a-protocol` |
| **Healthcare Safety** | SHA-256 hash chains, HIPAA consent scopes, SMART auth |

---

**ATLAS demonstrates the endgame of healthcare AI: powerful multi-agent intelligence, constrained by cryptographic safety, patient consent, and interoperable standards.**
