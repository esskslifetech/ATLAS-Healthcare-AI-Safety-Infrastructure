# Real patient cohorts for ATLAS validation

Four real, de-identified clinical datasets, converted to FHIR R4 by
`scripts/build-real-patient-fixtures.py` (stdlib-only) and exercised by
`scripts/validate-real-patients.mjs` (FHIR client → SHARPFhirIntegration
coordinator → consent/audit → all three triage engines).

| Cohort | Patients | Source | Licence |
|---|---|---|---|
| Cleveland heart disease | 303 | UCI ML Repository, Cleveland subset (`processed.cleveland.data`), Janosi et al. 1989, doi:10.24432/C52P4X | CC BY 4.0 |
| Diabetes | 442 | Efron et al. (2004) cohort, raw values via scikit-learn bundled data | BSD-3 (sklearn) / public research data |
| Breast cancer FNA | 569 | Wisconsin FNA measurements (Wolberg), via scikit-learn | BSD-3 (sklearn) / public research data |
| MIMIC-IV demo subset | 10 | PhysioNet MIMIC-IV demo (100 patients) via PyHealth test resources (`test-resources/core/mimic4demo`) | ODbL 1.0 (MIMIC) |

Total: **1,324 real patients** (plus the 2 HAPI/NHANES patients in `../hapi-nhanes/`).

## Provenance & integrity

- `raw/cleveland/processed.cleveland.data` — byte-identical to the UCI archive file.
  Cross-verified against an independent fetch of the UCI URL: identical first/last
  rows, 303 rows × 14 fields, missing markers `?` ×6 (ca ×4, thal ×2).
- `raw/sklearn/diabetes_raw.csv` — sklearn's bundled `diabetes_data_raw.csv.gz`
  (natural units; header added, target appended from `diabetes_target.csv.gz`).
  Sex codes per StatLib codebook: 1 = male (235), 2 = female (207).
- `raw/sklearn/breast_cancer.csv` — sklearn `load_breast_cancer()` export;
  target 0 = malignant (212), 1 = benign (357).
- `raw/mimic4demo/*.csv` — PyHealth test-resource slice of the PhysioNet
  MIMIC-IV demo. Subjects 10001–10010 are real demo patients (ICU admissions,
  2017–2019); rows 1–3 are PyHealth parser-test stubs and are **excluded**.
  This slice has no `chartevents` table (no charted vitals) — labs, diagnoses,
  and prescriptions only.

## Mapping decisions (documented, values never altered/imputed)

- **Synthetic identity anchors**: survey cohorts record age but no birth date, so
  `birthDate = 2026-06-01 − age` (same convention as the HAPI fixtures: generated
  identity over real measurements). Within-encounter observation timestamps are
  sequenced by minutes under that anchor solely to make `-date` sorts
  deterministic. Breast cohort has no age/sex fields: `birthDate` omitted
  (coordinator age = null), gender = female per cohort definition.
- **Missing data stays missing**: Cleveland `?` values and empty MIMIC lab values
  omit the Observation entirely — nothing is imputed.
- **LOINC where standard**: resting systolic BP 8480-6, cholesterol 18262-6,
  heart rate 8867-4, fasting glucose 2345-7, BMI 39156-5, MAP 8478-3, LDL 13457-7,
  HDL 2085-9, core MIMIC labs (glucose/potassium/sodium/chloride/bicarbonate/
  anion gap). Research-only measurements keep local code systems
  (`http://atlas.local/CodeSystem/...`) with the original field names as codes.
- **Known mapping caveats surfaced by validation**: Cleveland `thalach` is
  *maximum exercise* heart rate, not resting HR (flagged via Observation.note);
  Cleveland BP is systolic-only (no diastolic exists in the source), so no
  assembled BP reading can form; diabetes progression target is a 1-year
  outcome and is not emitted as a baseline resource.
- **MIMIC dates** are de-identification shifted into the 2150s; conversion
  re-anchors by −133 years (intervals unchanged) so ages are interpretable.
  Prescriptions carry no status in MIMIC; modelled as `active` orders
  (coordinator schema requires a status). ICD-10-CM used as coded
  (version 9 → `icd-9-cm` system).

## Validation findings (2026-12-21, `validate-real-patients.mjs`: 23/23 checks)

All 1,324 patients processed end-to-end (FHIR client → coordinator summaries)
with zero errors in ~4s local (~330 patients/s). Per-patient condition/
medication/lab counts match the raw files exactly; Cleveland ages faithful;
missing birthDates (569 breast patients) degrade to age=null.

Empirical limitations surfaced by real data (documented, not yet fixed):

1. **Systolic-only blood pressure forms no reading.** Cleveland records resting
   systolic without diastolic; the coordinator requires the pair, so 98 patients
   with systolic ≥140 mmHg produced **zero** hypertension alerts.
2. **No BMI / mean-arterial-pressure vitals.** 99 diabetes patients have BMI ≥30
   and all 442 have MAP observations, but neither maps into coordinator `Vitals`,
   so no related alerts exist. The only alert code fired across all cohorts was
   `tachycardia` (295×, all Cleveland *exercise-max* heart rates — a mapping
   caveat flagged in the Observation note; thalach is not a resting HR).
3. **Silent ischemia dominates real cardiology cohorts.** 105 of 139
   angiography-positive Cleveland patients (76%) report *no* chest pain
   (cp=4). Symptom triage correctly stays low for them (negation respected:
   pkg/ai ROUTINE, api SEMI_URGENT) — asymptomatic disease is inherently
   invisible to symptom-based triage and needs screening/risk scoring instead.
   Conversely "non-anginal chest pain" (cp=3, disease-negative) escalates to
   EMERGENT in all engines via substring matching — safe-side over-triage.
4. **`calculateAge` returned negative ages for future birthDates** (MIMIC-style
   shifted dates). Fixed: future birthDate → age null (regression tests in
   `sharp-fhir-integration.security.test.ts`).

## Reproduce

```bash
python3 scripts/build-real-patient-fixtures.py /tmp/atlas-real-fhir   # conversion only
node scripts/validate-real-patients.mjs                              # conversion + full run
```
