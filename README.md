# 🏥 Project ATLAS — AI Clinical Decision Engine

**Safety infrastructure for healthcare AI: consent, audit, and identity as open, plug-and-play tools.**

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)
![Build](https://img.shields.io/badge/build-passing-brightgreen.svg)
![Tests](https://img.shields.io/badge/tests-39_passing-brightgreen.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)
![FHIR](https://img.shields.io/badge/FHIR-R4-informational.svg)

ATLAS is a multi-agent clinical decision engine that wraps AI triage in the infrastructure
regulated healthcare requires: HIPAA-scoped consent checked before any data access, a
SHA-256 hash-chained audit trail on every action, SMART on FHIR identity, and standard
protocol surfaces (MCP, A2A, FHIR R4) that any agent platform can plug into.

## Contents

- [Highlights](#highlights)
- [Quick Start](#quick-start)
- [How It Works](#how-it-works)
- [Architecture](#architecture)
- [Packages](#packages)
- [API Reference](#api-reference)
- [MCP Servers](#mcp-servers)
- [Configuration](#configuration)
- [Testing](#testing)
- [Project Structure](#project-structure)
- [Production Notes](#production-notes)
- [License](#license)

## Highlights

**Clinical reasoning**
- GPT-4 Turbo triage over unstructured symptom narratives, with a deterministic rule-based engine as an always-available fallback
- ICD-10-mapped differential diagnoses, red-flag detection, vital-sign threshold analysis
- Medication interaction and contraindication checking against allergies
- Care pathway routing across ED, Urgent Care, and Primary Care

**Safety & security**
- SHA-256 hash-chained audit log — every event links to its predecessor; tampering breaks chain validation
- Consent-first data access: scope- and purpose-bound policies, revocation, expiration, and emergency break-the-glass override
- SMART on FHIR OAuth2 with PKCE, `.well-known` discovery, and token lifecycle management
- SHARP propagation tokens (HMAC-SHA256) carry patient context across agent boundaries

**Interoperability**
- MCP servers for audit and consent — usable from any MCP-compatible agent platform
- A2A message bus with typed handoffs (PENDING → ACCEPTED → COMPLETED / FAILED)
- FHIR R4 client for Patient, Condition, Observation, MedicationRequest, Encounter, Bundle
- REST API with an interactive dashboard, correlation IDs, and sliding-window rate limiting

**Engineering**
- TypeScript strict mode across an 11-package npm-workspaces monorepo
- Composable `Result`-style APIs on every subsystem
- Circuit breakers on external calls; 39 unit/integration tests; typed ESLint

## Quick Start

**Requires Node.js ≥ 20 and npm ≥ 10.**

```bash
git clone https://github.com/esskslifetech/ATLAS-Healthcare-AI-Safety-Infrastructure
cd ATLAS-Healthcare-AI-Safety-Infrastructure
npm install
```

Environment configuration is optional — every setting has a working default.
To customize, copy the annotated template:

```bash
cp .env.example .env
```

| Command | What it does |
|---|---|
| `npm run demo` | "Maria's Monday" end-to-end scenario (consent → triage → coordination → audit) |
| `npm run api` | REST API + interactive dashboard on `http://localhost:3000` |
| `npm test` | Jest suites (39 tests across 6 suites) |
| `npm run build` | Compile all packages via the `tsc -b` project graph |
| `npm run dev` | Print the system status manifest |
| `npm run lint` | Typed ESLint |

### Run the demo

```bash
npm run demo
```

The scenario walks a 41-year-old patient reporting crushing chest pain through the full
pipeline and prints the result of every stage:

- Consent verification: **GRANTED** (scoped policy created and enforced)
- Triage: **EMERGENT → ED**, top differential Acute Myocardial Infarction
- Coordination: **EMERGENCY_ESCALATION** with next steps, patient and provider notifications
- Audit: hash chain **VALID**, HIPAA compliance **COMPLIANT**, exit code 0

The demo queries the public `hapi.fhir.org` sandbox by default, so it completes in
roughly 30 seconds including live network calls.

### Run the API server

```bash
npm run api
```

Open [http://localhost:3000/](http://localhost:3000/) in a browser for the dashboard:
live health and audit-chain status, a triage form wired to the preview and audit-writing
endpoints, and pretty-printed JSON responses. API clients receive the same route as JSON
docs (content-negotiated on `Accept`).

## How It Works

A patient types: *"I have chest pain and my left arm is numb."*

```
1. 🤖  Triage classifies EMERGENT urgency — GPT-4 when an API key is configured,
       otherwise the built-in rule-based clinical engine
2. 🛡️  Consent is verified before any medical history is accessed
3. 📋  The patient record is fetched over FHIR R4
4. 🏥  Care is routed to the nearest ED with specialist recommendations
5. 🔐  Every step lands in the SHA-256 hash-chained audit trail
```

Triage decisions complete in under 3 seconds. Agents communicate over the A2A bus with
SHARP context propagation; external calls are guarded by circuit breakers; failures
degrade to safe, clearly-labeled fallbacks rather than silent defaults.

## Architecture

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
│            │              │              │           │                │
│  ┌─────────▼──────┐ ┌─────▼──────┐ ┌────▼────┐ ┌───▼─────────┐       │
│  │ AI Triage Agent│ │Triage Agent│ │  Proxy  │ │  Referral   │       │
│  │ (GPT-4 Turbo)  │ │ (Rule-Based│ │  Agent  │ │    Agent    │       │
│  │ atlas-ai-core  │ │   ICD-10)  │ │         │ │             │       │
│  └────────────────┘ └────────────┘ └─────────┘ └─────────────┘       │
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

## Packages

| Package | Role | Core logic |
|---|---|---|
| `atlas-ai-core` | LLM triage with structured output + rule-based fallback | [`AITriageAgent.analyzeSymptoms()`](packages/atlas-ai-core/src/index.ts) |
| `atlas-agent-triage` | Rule-based clinical engine (ICD-10, vitals, red flags) | [`TriageEngine.assessUrgency()`](packages/atlas-agent-triage/src/triage-agent.ts) |
| `atlas-agent-coordinator` | Care coordination orchestrator with SHARP-wired FHIR access | [`callAgent()`](packages/atlas-agent-coordinator/src/care-coordinator.ts) |
| `atlas-agent-proxy` | Patient-facing communication layer | [`PatientProxyAgent.processMessage()`](packages/atlas-agent-proxy/src/patient-proxy.ts) |
| `atlas-a2a-protocol` | A2A message bus + SHARP Extension Specs | [`A2AProtocolManager.initiateHandoff()`](packages/atlas-a2a-protocol/src/index.ts) |
| `atlas-std-fhir` | FHIR R4 client (Patient, Observation, Meds, Conditions) | [`client.ts`](packages/atlas-std-fhir/src/client.ts) |
| `atlas-tool-consent` | HIPAA-scoped consent engine | [`consent-engine.ts`](packages/atlas-tool-consent/src/consent-engine.ts) |
| `atlas-tool-audit` | Hash-chained audit logger | [`audit-logger.ts`](packages/atlas-tool-audit/src/audit-logger.ts) |
| `atlas-tool-identity` | SMART on FHIR OAuth2 identity bridge + PKCE | [`identity-bridge.ts`](packages/atlas-tool-identity/src/identity-bridge.ts) |
| `atlas-mcp-audit` | MCP server — cryptographic audit trail | [`server.ts`](packages/atlas-mcp-audit/src/server.ts) |
| `atlas-mcp-consent` | MCP server — consent management | [`server.ts`](packages/atlas-mcp-consent/src/server.ts) |

## API Reference

Every response carries a correlation ID (`x-request-id`). Errors return a structured
envelope: `{ success: false, requestId, code, error }`. The triage endpoints are
rate-limited to 20 requests per 60 s per client (tunable, see
[Configuration](#configuration)); successful responses carry `x-ratelimit-*` headers and
429s include `retry-after`. Audit summaries are privacy-aware: patients appear only as
SHA-256 references.

| Endpoint | Method | Description |
|---|---|---|
| `/` | GET | Dashboard (browsers) or endpoint docs JSON (`Accept: application/json`) |
| `/health` | GET | Liveness, uptime, memory, audit summary (event count, chain state, latest hash) |
| `/ready` | GET | Readiness check with full audit-chain validation |
| `/triage/preview` | POST | Side-effect-free triage — no audit events written |
| `/triage` | POST | Triage + SHA-256-chained audit session (5 linked events: patient input → consent → triage result → care coordination → session complete) |
| `/audit?limit=20` | GET | Privacy-aware audit summary (max 100 events) |
| `/audit/validate` | GET | Full hash-chain validation (`valid`, `totalEvents`) |

Triage request body (strictly validated; malformed input is rejected with `VALIDATION_ERROR`):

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

## MCP Servers

Both MCP servers speak stdio JSON-RPC and expose their tools to any MCP-compatible
agent platform.

```bash
# Audit — tools: log_audit_event, query_audit_events,
#                verify_audit_trail, get_audit_statistics
node packages/atlas-mcp-audit/dist/server.js

# Consent — tools: request_consent, check_consent,
#                  revoke_consent, get_consent_history
node packages/atlas-mcp-consent/dist/server.js
```

Client configuration (after `npm run build`):

```json
{
  "mcpServers": {
    "atlas-audit":   { "command": "node", "args": ["<repo>/packages/atlas-mcp-audit/dist/server.js"] },
    "atlas-consent": { "command": "node", "args": ["<repo>/packages/atlas-mcp-consent/dist/server.js"] }
  }
}
```

## Configuration

All settings are optional. The annotated [`.env.example`](.env.example) is the full
reference; dotenv loads `.env` automatically for `npm run api` and `npm run demo`.

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | *(unset)* | Enables GPT-4 triage; unset → rule-based engine |
| `FHIR_BASE_URL` | `https://hapi.fhir.org/baseR4` | FHIR R4 server endpoint |
| `FHIR_TOKEN` | *(unset)* | Bearer token for authenticated FHIR servers |
| `SHARP_SESSION_SECRET` | dev default | HMAC secret for SHARP propagation tokens |
| `PORT` | `3000` | API server port |
| `ATLAS_CORS_ORIGIN` | open | Comma-separated allowed CORS origins |
| `ATLAS_FRAME_OPTION` | *(unset)* | `DENY` / `SAMEORIGIN` to restrict dashboard iframe embedding |
| `ATLAS_RATE_LIMIT_MAX_REQUESTS` | `20` | Rate-limit window size |
| `ATLAS_RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window length |
| `ATLAS_AUDIT_REPORT_LIMIT` | `20` | Max events returned by `GET /audit` |
| `ATLAS_JSON_LIMIT` | `32kb` | Max JSON body size |
| `ATLAS_REQUIRE_EXPLICIT_CONSENT` | *(unset)* | `true` → `/triage` requires `consent.provided` |
| `ATLAS_TRUST_PROXY` | `true` | Express trust-proxy setting; `false` when not behind a trusted reverse proxy |

## Testing

```bash
npm test
```

Six suites, 39 tests, covering:

- **Audit** — hash-chain construction, pristine-chain validation, tamper detection, schema enforcement
- **Consent** — grant, scope denial, purpose binding, expiration, revocation
- **Triage** — urgency classification matrix, vital-sign escalation, ICD-10 mapping, contraindications, input validation
- **A2A** — agent registration/discovery, message delivery, full handoff lifecycle
- **SHARP** — propagation token creation, validation, tamper rejection, cross-agent propagation
- **AI core** — rule-based fallback behavior without an API key
- **Core primitives** — concept-level checks for hash consistency, session state, consent references, circuit-breaker states, FHIR resource shapes, and error/`Result` semantics

Package suites live next to the code they test (`packages/*/src/*.test.ts`); a root suite
in `src/` covers the cross-cutting primitives. All run through a single root Jest
configuration.

## Project Structure

```text
.
├── src/                          # Root application
│   ├── index.ts                  # System status CLI (npm run dev)
│   └── demo/
│       ├── maria-scenario.ts     # End-to-end demo (npm run demo)
│       └── api-demo.ts           # REST API + dashboard (npm run api)
├── packages/                     # 11 workspace packages (see Packages)
├── .env.example                  # Annotated configuration reference
├── jest.config.js                # Root test configuration
└── tsconfig.json                 # Root of the tsc -b project graph
```

## Production Notes

The defaults are tuned for local evaluation. Before any real deployment:

- Set a strong `SHARP_SESSION_SECRET` (the built-in default is for development only).
- Restrict embedding and origins: `ATLAS_FRAME_OPTION=SAMEORIGIN` (or `DENY`) and an explicit `ATLAS_CORS_ORIGIN` allowlist.
- Point `FHIR_BASE_URL` at your own FHIR server with `FHIR_TOKEN` / SMART credentials — the public HAPI sandbox is read-only for anonymous clients, so resource writes require an authenticated server.
- Identity token issuance requires a SMART on FHIR authorization server; without one, the demo issues a clearly-labeled local fallback token.
- Audit and consent stores are in-memory; wire a persistent storage adapter for retention requirements.
- Session context is in-memory and single-instance; add shared state (e.g., Redis) for horizontal scaling.

## License

MIT — see [LICENSE](LICENSE).
