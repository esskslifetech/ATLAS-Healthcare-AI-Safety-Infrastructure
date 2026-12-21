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
  *maximum exercise* heart rate, not resting HR — deliberately locally coded
  (`max-heart-rate-exercise`, plus an Observation.note) instead of LOINC 8867-4
  so it cannot masquerade as a resting heart rate; Cleveland BP is systolic-only
  (no diastolic exists in the source) — the coordinator now assembles partial
  BP readings and alerts on either component; diabetes progression target is a
  1-year outcome and is not emitted as a baseline resource.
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

Fixed after first run (regression tests in Jest + harness checks below):

1. **Systolic-only blood pressure now alerts.** Partial BP readings (either
   component) assemble and alert: all 98 Cleveland patients with systolic ≥140
   now produce hypertension/hypertensive-crisis alerts (≥180 = crisis).
2. **BMI and MAP are now vitals.** LOINC 39156-5 / 8478-3 extraction added:
   obesity (BMI ≥30, warning), underweight (<18.5, warning), low MAP (<65,
   critical). All 99 obese diabetes patients alert. Cleveland `thalach`
   (exercise-max HR) is locally coded, eliminating 295 false tachycardia alerts.
3. **Vitals floors in API + AI-core triage.** Abnormal vitals (HR, BP, SpO2,
   temperature, respiratory rate) now escalate urgency in all three engines —
   e.g. "mild cough" with HR 145 → URGENT everywhere (package agent already did).
4. **`calculateAge` negative ages** for future birthDates → null (fixed earlier).

Remaining inherent limitation (documented, not fixable by symptom triage):

5. **Silent ischemia dominates real cardiology cohorts.** 105 of 139
   angiography-positive Cleveland patients (76%) report *no* chest pain
   (cp=4). Symptom triage correctly stays low for them (negation respected:
   pkg/ai ROUTINE, api SEMI_URGENT) — asymptomatic disease is inherently
   invisible to symptom-based triage and needs screening/risk scoring instead.
   Conversely "non-anginal chest pain" (cp=3, disease-negative) escalates to
   EMERGENT in all engines via substring matching — safe-side over-triage,
   deliberately retained (capping it would risk under-triage).

## Reproduce

```bash
python3 scripts/build-real-patient-fixtures.py /tmp/atlas-real-fhir   # conversion only
node scripts/validate-real-patients.mjs                              # conversion + full run
```
