#!/usr/bin/env python3
"""
Convert real patient datasets (committed under scripts/fixtures/real-patients/raw/)
into FHIR R4 resources for ATLAS validation. Stdlib only.

Cohorts (all real, de-identified patient data; see ../fixtures/real-patients/README.md
for provenance, licences, and every mapping decision):

  cleveland  UCI Heart Disease (Cleveland subset), 303 patients, CC BY 4.0
  diabetes   Efron et al. diabetes cohort via scikit-learn bundled raw data, 442 patients
  breast     Wisconsin breast-cancer FNA measurements via scikit-learn, 569 patients
  mimic      MIMIC-IV demo subset via PyHealth test resources, 10 ICU patients, ODbL 1.0

Usage: python3 scripts/build-real-patient-fixtures.py <output-dir>
Writes one JSON per cohort: {cohort, patients, observations, conditions, medications}.
Values are never altered or imputed; missing source values ('?'/empty) omit the
resource. Synthetic identity fields (birthDate anchors, encounter sequencing) are
documented inline where they occur.
"""
import csv
import json
import os
import sys
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "fixtures", "real-patients", "raw")
ANCHOR = datetime(2026, 6, 1, 9, 0, 0)  # synthetic encounter anchor for survey cohorts
LOCAL_CLEV = "http://atlas.local/CodeSystem/cleveland-heart"
LOCAL_FNA = "http://atlas.local/CodeSystem/wisconsin-fna"
LOCAL_MIMIC = "http://atlas.local/CodeSystem/mimic-lab-item"
ICD10 = "http://hl7.org/fhir/sid/icd-10-cm"
ICD9 = "http://hl7.org/fhir/sid/icd-9-cm"
LOINC = "http://loinc.org"


def anchor_birthdate(age_years: int) -> str:
    """Survey cohorts record age but no birth date; anchor age at ANCHOR (documented)."""
    return f"{ANCHOR.year - int(age_years):04d}-06-01"


def seq_time(minute_offset: int) -> str:
    """Within-encounter sequencing so '-date' sorts are deterministic (values unchanged)."""
    return (ANCHOR + timedelta(minutes=minute_offset)).strftime("%Y-%m-%dT%H:%M:%SZ")


def qty(value, unit):
    return {"value": float(value), "unit": unit, "system": "http://unitsofmeasure.org", "code": unit}


def obs(oid, patient_id, coding, when, text=None, value_quantity=None, value_boolean=None,
        value_code=None, note=None):
    code = {"coding": [coding]}
    if text:
        code["text"] = text
    o = {
        "resourceType": "Observation",
        "id": oid,
        "status": "final",
        "code": code,
        "subject": {"reference": f"Patient/{patient_id}"},
        "effectiveDateTime": when,
    }
    if value_quantity is not None:
        o["valueQuantity"] = value_quantity
    if value_boolean is not None:
        o["valueBoolean"] = bool(value_boolean)
    if value_code is not None:
        o["valueCodeableConcept"] = value_code
    if note:
        o["note"] = [{"text": note}]
    return o


def condition(cid, patient_id, system, code, display, when, text=None, status="active"):
    coding = {"system": system, "code": code}
    if display:
        coding["display"] = display
    c = {
        "resourceType": "Condition",
        "id": cid,
        "clinicalStatus": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/condition-clinical", "code": status}]},
        "code": {"coding": [coding]},
        "subject": {"reference": f"Patient/{patient_id}"},
        "recordedDate": when,
    }
    if text:
        c["code"]["text"] = text
    return c


# --------------------------------------------------------------------------- Cleveland
CP_LABELS = {1: "typical angina", 2: "atypical angina", 3: "non-anginal pain", 4: "asymptomatic"}
RESTECG_LABELS = {0: "normal", 1: "ST-T wave abnormality", 2: "left ventricular hypertrophy by Estes criteria"}
SLOPE_LABELS = {1: "upsloping", 2: "flat", 3: "downsloping"}
THAL_LABELS = {3: "normal", 6: "fixed defect", 7: "reversible defect"}


def build_cleveland():
    path = os.path.join(RAW, "cleveland", "processed.cleveland.data")
    patients, observations, conditions = [], [], []
    with open(path) as f:
        rows = [line.strip().split(",") for line in f if line.strip()]
    for i, r in enumerate(rows):
        pid = f"cleveland-{i + 1:04d}"
        age, sex, cp, trestbps, chol, fbs, restecg, thalach, exang, oldpeak, slope, ca, thal, num = r
        patients.append({
            "resourceType": "Patient", "id": pid,
            "gender": "female" if float(sex) == 0 else "male",
            "birthDate": anchor_birthdate(int(float(age))),
        })
        # Emission order = sort order under '-date' with _count=10: vitals-relevant
        # observations are sequenced last so they survive truncation.
        seq = 0

        def t():
            nonlocal seq
            seq += 1
            return seq_time(seq)

        def local(val, label):
            return {"coding": [{"system": LOCAL_CLEV, "code": str(val), "display": label}]}

        observations.append(obs(f"{pid}-cp", pid, {"system": LOCAL_CLEV, "code": "cp", "display": "Chest pain type"},
                                t(), value_code=local(int(float(cp)), CP_LABELS[int(float(cp))])))
        observations.append(obs(f"{pid}-restecg", pid, {"system": LOCAL_CLEV, "code": "restecg", "display": "Resting ECG result"},
                                t(), value_code=local(int(float(restecg)), RESTECG_LABELS[int(float(restecg))])))
        observations.append(obs(f"{pid}-exang", pid, {"system": LOCAL_CLEV, "code": "exang", "display": "Exercise induced angina"},
                                t(), value_boolean=float(exang) == 1))
        observations.append(obs(f"{pid}-slope", pid, {"system": LOCAL_CLEV, "code": "slope", "display": "Slope of peak exercise ST segment"},
                                t(), value_code=local(int(float(slope)), SLOPE_LABELS[int(float(slope))])))
        observations.append(obs(f"{pid}-oldpeak", pid, {"system": LOCAL_CLEV, "code": "oldpeak", "display": "ST depression induced by exercise"},
                                t(), value_quantity=qty(oldpeak, "mm")))
        if ca != "?":
            observations.append(obs(f"{pid}-ca", pid, {"system": LOCAL_CLEV, "code": "ca", "display": "Number of major vessels colored by fluoroscopy"},
                                    t(), value_quantity=qty(ca, "1")))
        if thal != "?":
            observations.append(obs(f"{pid}-thal", pid, {"system": LOCAL_CLEV, "code": "thal", "display": "Thalassemia"} ,
                                    t(), value_code=local(int(float(thal)), THAL_LABELS.get(int(float(thal)), "unknown"))))
        observations.append(obs(f"{pid}-chol", pid, {"system": LOINC, "code": "18262-6", "display": "Cholesterol in Serum or Plasma"},
                                t(), value_quantity=qty(chol, "mg/dL")))
        observations.append(obs(f"{pid}-fbs", pid, {"system": LOINC, "code": "2345-7", "display": "Glucose [Mass/volume] in Serum or Plasma"},
                                t(), text="Fasting blood sugar > 120 mg/dL", value_boolean=float(fbs) == 1))
        observations.append(obs(f"{pid}-thalach", pid, {"system": LOCAL_CLEV, "code": "max-heart-rate-exercise", "display": "Maximum heart rate achieved (exercise test)"},
                                t(), value_quantity=qty(thalach, "/min"),
                                note="Maximum heart rate achieved during exercise testing (not a resting measurement)"))
        observations.append(obs(f"{pid}-trestbps", pid, {"system": LOINC, "code": "8480-6", "display": "Systolic blood pressure"},
                                t(), text="Resting systolic blood pressure", value_quantity=qty(trestbps, "mm[Hg]")))
        if int(float(num)) > 0:
            conditions.append(condition(f"{pid}-cond", pid, ICD10, "I25.9",
                                        "Chronic ischemic heart disease, unspecified", seq_time(0),
                                        text=f"Angiographic coronary artery disease present (original severity grade {int(float(num))} of 4; 0 = absent)"))
    return {"cohort": "cleveland", "patients": patients, "observations": observations,
            "conditions": conditions, "medications": []}


# --------------------------------------------------------------------------- Diabetes
def build_diabetes():
    path = os.path.join(RAW, "sklearn", "diabetes_raw.csv")
    patients, observations, conditions = [], [], []
    serum = [
        ("s1", "18262-6", "Cholesterol in Serum or Plasma", "tc", "mg/dL", "Total serum cholesterol (tc)"),
        ("s2", "13457-7", "Cholesterol in LDL [Mass/volume] in Serum or Plasma", "ldl", "mg/dL", "Low-density lipoproteins (ldl)"),
        ("s3", "2085-9", "Cholesterol in HDL [Mass/volume] in Serum or Plasma", "hdl", "mg/dL", "High-density lipoproteins (hdl)"),
        ("s6", "2345-7", "Glucose [Mass/volume] in Serum or Plasma", "glu", "mg/dL", "Blood sugar level (glu)"),
    ]
    with open(path) as f:
        for i, row in enumerate(csv.DictReader(f)):
            pid = f"diabetes-{i + 1:04d}"
            # StatLib codebook: sex 1 = male, 2 = female (raw file; sklearn scales it).
            patients.append({
                "resourceType": "Patient", "id": pid,
                "gender": "male" if row["sex"] == "1" else "female",
                "birthDate": anchor_birthdate(int(float(row["age"]))),
            })
            conditions.append(condition(f"{pid}-cond", pid, ICD10, "E11.9",
                                        "Type 2 diabetes mellitus", seq_time(0),
                                        text="Diabetes cohort (Efron et al. 2004); all 442 participants are diabetes patients"))
            seq = 0

            def t():
                nonlocal seq
                seq += 1
                return seq_time(seq)

            for col, code, display, short, unit, text in serum:
                observations.append(obs(f"{pid}-{col}", pid, {"system": LOINC, "code": code, "display": display},
                                        t(), text=text, value_quantity=qty(row[col], unit)))
            observations.append(obs(f"{pid}-s4", pid, {"system": LOCAL_CLEV, "code": "tch", "display": "Total cholesterol/HDL ratio"},
                                    t(), value_quantity=qty(row["s4"], "1")))
            observations.append(obs(f"{pid}-s5", pid, {"system": LOCAL_CLEV, "code": "ltg", "display": "Log serum triglycerides"},
                                    t(), value_quantity=qty(row["s5"], "1")))
            observations.append(obs(f"{pid}-bmi", pid, {"system": LOINC, "code": "39156-5", "display": "Body mass index (BMI) [Mass/Area]"},
                                    t(), value_quantity=qty(row["bmi"], "kg/m2")))
            observations.append(obs(f"{pid}-bp", pid, {"system": LOINC, "code": "8478-3", "display": "Mean blood pressure"},
                                    t(), text="Average (mean arterial) blood pressure", value_quantity=qty(row["bp"], "mm[Hg]")))
            # target_progression_1y is a 1-year outcome, not a baseline measurement: omitted by design.
    return {"cohort": "diabetes", "patients": patients, "observations": observations,
            "conditions": conditions, "medications": []}


# --------------------------------------------------------------------------- Breast cancer FNA
def build_breast():
    path = os.path.join(RAW, "sklearn", "breast_cancer.csv")
    patients, observations, conditions = [], [], []
    with open(path) as f:
        reader = csv.DictReader(f)
        features = [c for c in reader.fieldnames if c != "target"]
        for i, row in enumerate(reader):
            pid = f"breast-{i + 1:04d}"
            # Dataset (FNA of breast masses) carries no age/sex fields; cohort is female
            # breast-mass patients. birthDate omitted rather than invented (age = null).
            patients.append({"resourceType": "Patient", "id": pid, "gender": "female"})
            malignant = int(float(row["target"])) == 0  # sklearn: 0 = malignant, 1 = benign
            if malignant:
                conditions.append(condition(f"{pid}-cond", pid, ICD10, "C50.919",
                                            "Malignant neoplasm of unspecified site of unspecified female breast", seq_time(0)))
            else:
                conditions.append(condition(f"{pid}-cond", pid, ICD10, "D24.9",
                                            "Benign neoplasm of unspecified breast", seq_time(0)))
            for j, feat in enumerate(features):
                observations.append(obs(f"{pid}-obs{j}", pid,
                                        {"system": LOCAL_FNA, "code": feat, "display": feat},
                                        seq_time(j + 1), value_quantity=qty(row[feat], "1")))
    return {"cohort": "breast", "patients": patients, "observations": observations,
            "conditions": conditions, "medications": []}


# --------------------------------------------------------------------------- MIMIC-IV demo subset
LAB_LOINC = {  # itemid -> (LOINC code, display); others keep local itemid codes
    50809: ("2339-0", "Glucose [Mass/volume] in Serum or Plasma"),
    50931: ("2339-0", "Glucose [Mass/volume] in Serum or Plasma"),
    51084: ("2028-9", "Bicarbonate in Serum or Plasma"),
    50822: ("6298-4", "Potassium [Moles/volume] in Serum or Plasma"),
    50971: ("6298-4", "Potassium [Moles/volume] in Serum or Plasma"),
    50824: ("2951-2", "Sodium [Moles/volume] in Serum or Plasma"),
    50983: ("2951-2", "Sodium [Moles/volume] in Serum or Plasma"),
    50806: ("2075-0", "Chloride [Moles/volume] in Serum or Plasma"),
    50902: ("2075-0", "Chloride [Moles/volume] in Serum or Plasma"),
    50868: ("33037-3", "Anion gap in Serum or Plasma"),
}
YEAR_SHIFT = -133  # demo dates are shifted into the 2150s; re-anchor to the demo's 2017-2019 window


def shift_dt(s):
    if not s:
        return None
    dt = datetime.strptime(s.strip(), "%Y-%m-%d %H:%M:%S")
    try:
        dt = dt.replace(year=dt.year + YEAR_SHIFT)
    except ValueError:  # Feb 29 into a non-leap year
        dt = dt.replace(year=dt.year + YEAR_SHIFT, day=28)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def read_csv(name):
    with open(os.path.join(RAW, "mimic4demo", name)) as f:
        return list(csv.DictReader(f))


def build_mimic():
    patients_rows = [r for r in read_csv("patients.csv") if len(r.get("subject_id") or "") > 3]
    admissions = {r["hadm_id"]: r for r in read_csv("admissions.csv")}
    labels = {int(r["itemid"]): r["label"] for r in read_csv("d_labitems.csv")}
    patients, observations, conditions, medications = [], [], [], []
    skipped_labs = 0
    for r in patients_rows:
        sid = r["subject_id"]
        pid = f"mimic-{sid}"
        anchor_year = int(r["anchor_year"]) + YEAR_SHIFT
        patients.append({
            "resourceType": "Patient", "id": pid,
            "gender": "female" if r["gender"] == "F" else "male",
            "birthDate": f"{anchor_year - int(r['anchor_age']):04d}-01-01",
        })
    subject_ids = {r["subject_id"] for r in patients_rows}
    for r in read_csv("diagnoses_icd.csv"):
        if r["subject_id"] not in subject_ids:
            continue
        pid = f"mimic-{r['subject_id']}"
        adm = admissions.get(r["hadm_id"], {})
        when = shift_dt(adm.get("admittime")) or seq_time(0)
        system = ICD10 if r["icd_version"] == "10" else ICD9
        conditions.append(condition(f"{pid}-dx{r['seq_num']}-{r['hadm_id']}", pid, system,
                                    r["icd_code"], None, when, text=r["icd_code"]))
    for r in read_csv("prescriptions.csv"):
        if r["subject_id"] not in subject_ids:
            continue
        pid = f"mimic-{r['subject_id']}"
        coding = []
        if r.get("ndc"):
            coding = [{"system": "http://hl7.org/fhir/sid/ndc", "code": r["ndc"]}]
        med = {
            "resourceType": "MedicationRequest",
            "id": f"{pid}-rx{len(medications)}",
            # MIMIC prescriptions carry no status column; modelled as active orders for
            # the admission (documented choice; coordinator schema requires a status).
            "status": "active",
            "intent": "order",
            "medicationCodeableConcept": {"coding": coding, "text": r["drug"]},
            "subject": {"reference": f"Patient/{pid}"},
            "authoredOn": shift_dt(r["starttime"]),
        }
        dose_bits = [b for b in [r.get("dose_val_rx"), r.get("dose_unit_rx")] if b]
        if dose_bits:
            dose = " ".join(dose_bits)
            if r.get("route"):
                dose += f" ({r['route']})"
            med["dosageInstruction"] = [{"text": dose}]
        medications.append(med)
    for r in read_csv("labevents.csv"):
        if r["subject_id"] not in subject_ids:
            continue
        if not (r.get("valuenum") or "").strip():
            skipped_labs += 1
            continue
        pid = f"mimic-{r['subject_id']}"
        itemid = int(float(r["itemid"]))
        if itemid in LAB_LOINC:
            code_, display = LAB_LOINC[itemid]
            coding = {"system": LOINC, "code": code_, "display": display}
        else:
            coding = {"system": LOCAL_MIMIC, "code": str(itemid), "display": labels.get(itemid, f"MIMIC item {itemid}")}
        o = obs(f"{pid}-lab{len(observations)}", pid, coding, shift_dt(r["charttime"]),
                value_quantity=qty(float(r["valuenum"]), r.get("valueuom") or "1"))
        if r.get("flag") == "abnormal":
            o["interpretation"] = [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/v3-ObservationValue",
                                                 "code": "abn", "display": "Abnormal"}]}]
        observations.append(o)
    result = {"cohort": "mimic", "patients": patients, "observations": observations,
              "conditions": conditions, "medications": medications}
    result["_skipped_lab_rows_no_value"] = skipped_labs
    return result


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "/tmp/atlas-real-fhir"
    os.makedirs(out_dir, exist_ok=True)
    summary = {}
    for builder in (build_cleveland, build_diabetes, build_breast, build_mimic):
        data = builder()
        skipped = data.pop("_skipped_lab_rows_no_value", 0)
        with open(os.path.join(out_dir, f"{data['cohort']}.json"), "w") as f:
            json.dump(data, f)
        summary[data["cohort"]] = {
            "patients": len(data["patients"]),
            "observations": len(data["observations"]),
            "conditions": len(data["conditions"]),
            "medications": len(data["medications"]),
            **({"skipped_lab_rows_no_value": skipped} if skipped else {}),
        }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
