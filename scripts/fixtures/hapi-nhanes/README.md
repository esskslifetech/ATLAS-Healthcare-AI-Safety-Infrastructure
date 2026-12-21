# Real-server FHIR fixtures (HAPI sandbox / NHANES)

Captured 2026-12-21 from https://hapi.fhir.org/baseR4 (public sandbox).
Resources carry the server's own provenance tag: *"Real NHANES measurements;
name, MRN and birth date are generated"* (synthetic identity over real
NHANES examination/lab measurements, served by karyon.bio).

| File | Source query | Contents |
|---|---|---|
| `patient-nhanes-111523.json` | `GET /Patient?_count=2` | Josephine Pemberton, F, b. 1966 |
| `patient-nhanes-114998.json` | `GET /Patient?_count=2` | Amos Mercado, M, b. 1945 |
| `observations-bundle.json` | `GET /Observation?patient=<id>&code=8480-6,8462-4,8867-4,...` | 111523: BP 116/78, HR 63 · 114998: SBP 135, HR 45 (bradycardic) |
| `conditions-114998-bundle.json` | `GET /Condition?patient=nhanes-114998` | Hodgkin lymphoma C81.10, in remission |
| `medications-111523-bundle.json` | `GET /MedicationRequest/1151684` (full resource) | Acetaminophen 325 MG, `intent: order` (representative of 4 active records) |

Notes:
- Mostly fetched with `_elements=...` subsets, hence the `SUBSETTED` meta tag
  on the server copies (removed here; values are unaltered). The medication
  fixture uses the full resource because the subset omitted the required
  `intent` element. Blood pressure arrives
  as standalone LOINC 8480-6/8462-4 observations, not an 85354-9 panel —
  which is exactly the shape `SHARPFhirIntegration.extractVitals` must handle.
- Used by `scripts/validate-real-data.mjs` to exercise the FHIR client, the
  coordinator's SHARP-FHIR integration, and end-to-end consent/audit flows
  against real payloads without depending on sandbox availability at test time.
