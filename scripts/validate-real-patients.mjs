#!/usr/bin/env node
/**
 * ATLAS validation against four REAL patient cohorts (1,324 patients):
 *   cleveland  UCI Heart Disease, Cleveland subset (303)          CC BY 4.0
 *   diabetes   Efron et al. diabetes cohort (442)                 public research data
 *   breast     Wisconsin breast-cancer FNA measurements (569)      public research data
 *   mimic      MIMIC-IV demo subset via PyHealth (10 ICU patients) ODbL 1.0
 * See scripts/fixtures/real-patients/README.md for provenance and mappings.
 *
 * Pipeline: raw CSVs -> scripts/build-real-patient-fixtures.py -> FHIR resources ->
 * local FHIR server -> AtlasFhirClient + SHARPFhirIntegration coordinator ->
 * consent scopes -> clinical alerts; plus a Cleveland-strata triage battery
 * across all three engines. Expectations are computed independently from the
 * raw files in this script (never from the converter output).
 *
 * Prerequisite: npm run build.  Usage: node scripts/validate-real-patients.mjs
 * Exit code: 0 = all checks passed, 1 = failures.
 */
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const rawDir = join(here, 'fixtures', 'real-patients', 'raw');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// Silence per-operation SHARP audit lines on stdout during batch loops.
const origLog = console.log.bind(console);
console.log = (...args) => {
  if (!String(args[0]).startsWith('[SHARP-FHIR AUDIT]')) origLog(...args);
};

// ---------------------------------------------------------------------------
// 1. Convert raw datasets to FHIR resources
// ---------------------------------------------------------------------------
const fhirDir = mkdtempSync(join(tmpdir(), 'atlas-real-fhir-'));
const conv = spawnSync('python3', [join(here, 'build-real-patient-fixtures.py'), fhirDir], { encoding: 'utf8' });
if (conv.status !== 0) {
  console.error(conv.stderr);
  process.exit(1);
}
const convSummary = JSON.parse(conv.stdout);
console.log('Converter output:', JSON.stringify(convSummary), '\n');

const store = { patients: new Map(), observations: new Map(), conditions: new Map(), medications: new Map() };
const pushAll = (map, resources, keyOf) => {
  for (const r of resources) {
    const k = keyOf(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
};
const cohorts = {};
for (const name of ['cleveland', 'diabetes', 'breast', 'mimic']) {
  const data = JSON.parse(readFileSync(join(fhirDir, `${name}.json`), 'utf8'));
  cohorts[name] = data;
  for (const p of data.patients) store.patients.set(p.id, p);
  pushAll(store.observations, data.observations, (r) => r.subject.reference.replace('Patient/', ''));
  pushAll(store.conditions, data.conditions, (r) => r.subject.reference.replace('Patient/', ''));
  pushAll(store.medications, data.medications, (r) => r.subject.reference.replace('Patient/', ''));
}
// Synthetic edge patient: future birthDate (date-shifted extracts) must yield age=null.
store.patients.set('synthetic-future-baby', {
  resourceType: 'Patient', id: 'synthetic-future-baby', gender: 'female', birthDate: '2150-01-01',
});

// ---------------------------------------------------------------------------
// 2. Local FHIR fixture server (filters/sorts used by the coordinator)
// ---------------------------------------------------------------------------
function bundleOf(resources) {
  return { resourceType: 'Bundle', type: 'searchset', total: resources.length,
           entry: resources.map((resource) => ({ resource })) };
}
function queryList(list, url, { dateField, statusOf }) {
  let out = [...list];
  const status = url.searchParams.get('clinical-status') || url.searchParams.get('status');
  if (status && statusOf) out = out.filter((r) => statusOf(r) === status);
  const code = url.searchParams.get('code');
  if (code) {
    const wanted = new Set(code.split(','));
    out = out.filter((r) => (r.code?.coding ?? []).some((c) => wanted.has(c.code)));
  }
  const sort = url.searchParams.get('_sort');
  if (sort && sort.startsWith('-')) {
    const f = { date: dateField, 'recorded-date': 'recordedDate' }[sort.slice(1)] ?? sort.slice(1);
    out = out
      .map((r, idx) => ({ r, idx }))
      .sort((a, b) => (Date.parse(b.r[f] ?? 0) - Date.parse(a.r[f] ?? 0)) || (b.idx - a.idx))
      .map(({ r }) => r);
  }
  const total = out.length;
  const count = Number(url.searchParams.get('_count') ?? NaN);
  if (Number.isFinite(count)) out = out.slice(0, count);
  return { ...bundleOf(out), total };
}
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/fhir+json' }); res.end(JSON.stringify(body)); };
  const patientMatch = url.pathname.match(/^\/baseR4\/Patient\/([\w-]+)$/);
  if (req.method === 'GET' && patientMatch) {
    const p = store.patients.get(patientMatch[1]);
    return p ? json(200, p) : json(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found' }] });
  }
  const listRoute = (type, map, opts) => {
    const pid = url.searchParams.get('patient');
    return json(200, queryList(pid ? (map.get(pid) ?? []) : [...map.values()].flat(), url, opts));
  };
  if (req.method === 'GET' && url.pathname === '/baseR4/Observation') {
    return listRoute('Observation', store.observations, { dateField: 'effectiveDateTime' });
  }
  if (req.method === 'GET' && url.pathname === '/baseR4/Condition') {
    return listRoute('Condition', store.conditions, {
      dateField: 'recordedDate',
      statusOf: (r) => r.clinicalStatus?.coding?.[0]?.code,
    });
  }
  if (req.method === 'GET' && url.pathname === '/baseR4/MedicationRequest') {
    return listRoute('MedicationRequest', store.medications, { dateField: 'authoredOn', statusOf: (r) => r.status });
  }
  return json(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found', diagnostics: req.url }] });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const fhirBaseUrl = `http://127.0.0.1:${server.address().port}/baseR4`;
console.log(`Fixture FHIR server: ${fhirBaseUrl}\n`);

// ---------------------------------------------------------------------------
// 3. Independent expectations from the raw files
// ---------------------------------------------------------------------------
const readText = (p) => readFileSync(p, 'utf8');
const clevRows = readText(join(rawDir, 'cleveland', 'processed.cleveland.data'))
  .trim().split('\n').map((l) => l.split(','));
const clevNum = (r, i) => (r[i] === '?' ? null : Number(r[i]));
const clevDisease = clevRows.map((r) => clevNum(r, 13) > 0);
const clevSystolicHigh = clevRows.filter((r) => clevNum(r, 3) >= 140).length;
const clevSystolicCrisis = clevRows.filter((r) => clevNum(r, 3) >= 180).length;
const clevStrata = {};
clevRows.forEach((r, i) => {
  const key = `cp${Number(r[2])}${clevDisease[i] ? '+disease' : '-healthy'}`;
  (clevStrata[key] ??= []).push(i);
});

function parseCsv(text) {
  const lines = text.trim().replace(/\r\n/g, '\n').split('\n');
  const header = lines[0].split(',');
  return lines.slice(1).map((l) => {
    const cells = l.split(',');
    return Object.fromEntries(header.map((h, i) => [h, cells[i]]));
  });
}
const diabRows = parseCsv(readText(join(rawDir, 'sklearn', 'diabetes_raw.csv')));
const diabObese = diabRows.filter((r) => Number(r.bmi) >= 30).length;
const breastRows = parseCsv(readText(join(rawDir, 'sklearn', 'breast_cancer.csv')));
const breastMalignant = breastRows.filter((r) => r.target === '0').length;

const mimicPatients = parseCsv(readText(join(rawDir, 'mimic4demo', 'patients.csv')))
  .filter((r) => r.subject_id.length > 3);
const mimicDx = parseCsv(readText(join(rawDir, 'mimic4demo', 'diagnoses_icd.csv')));
const mimicRx = parseCsv(readText(join(rawDir, 'mimic4demo', 'prescriptions.csv')));
const mimicLabs = parseCsv(readText(join(rawDir, 'mimic4demo', 'labevents.csv')));
const countBy = (rows, key) => rows.reduce((m, r) => ((m[r[key]] = (m[r[key]] ?? 0) + 1), m), {});
const mimicDxBySubject = countBy(mimicDx, 'subject_id');
const mimicRxBySubject = countBy(mimicRx, 'subject_id');
const mimicLabsWithValue = mimicLabs.filter((r) => r.valuenum && r.valuenum.trim() !== '');
const mimicGlucoseValues = mimicLabsWithValue
  .filter((r) => ['50809', '50931'].includes(r.itemid))
  .map((r) => Number(r.valuenum));

// ---------------------------------------------------------------------------
// 4. Converter counts vs raw expectations
// ---------------------------------------------------------------------------
check('Cleveland: 303 patients, 139 disease conditions',
  cohorts.cleveland.patients.length === 303 && cohorts.cleveland.conditions.length === clevDisease.filter(Boolean).length && clevDisease.filter(Boolean).length === 139,
  `conditions=${cohorts.cleveland.conditions.length}`);
check('Diabetes: 442 patients / 442 conditions',
  cohorts.diabetes.patients.length === 442 && cohorts.diabetes.conditions.length === 442);
check('Breast: 569 patients, 212 malignant',
  cohorts.breast.patients.length === 569 && cohorts.breast.conditions.length === 569 && breastMalignant === 212);
const mimicRxReal = mimicRx.filter((r) => r.subject_id.length > 3).length;
check('MIMIC: 10 real patients (3 parser stubs excluded), meds match real-subject raw rows',
  cohorts.mimic.patients.length === 10 && cohorts.mimic.medications.length === mimicRxReal,
  `meds=${cohorts.mimic.medications.length} rawReal=${mimicRxReal} rawAll=${mimicRx.length}`);

// ---------------------------------------------------------------------------
// 5. FHIR client spot checks
// ---------------------------------------------------------------------------
const { AtlasFhirClient } = require(join(root, 'packages/atlas-std-fhir/dist/client.js'));
const fhir = new AtlasFhirClient({ baseUrl: fhirBaseUrl, timeout: 10000 });
try {
  const p1 = await fhir.read('Patient', 'cleveland-0001');
  check('FHIR client reads Cleveland patient (age 63 anchor → birthDate 1963-06-01)', p1.birthDate === '1963-06-01' && p1.gender === 'male', p1.birthDate);
  const breastObs = await fhir.search('Observation', { patient: 'breast-0001' });
  check('FHIR client returns all 30 real FNA measurements for breast-0001', breastObs.entry?.length === 30, `entries=${breastObs.entry?.length}`);
  const allMimicLabs = await fhir.search('Observation', { patient: 'mimic-10001' });
  const glu = (allMimicLabs.entry ?? []).map((e) => e.resource.valueQuantity?.value).filter((v) => typeof v === 'number');
  check('FHIR client serves real MIMIC lab values (incl. glucose 285 mg/dL)', glu.includes(285), `values=${glu.join(',')}`);
} catch (e) {
  check('FHIR client spot checks', false, e.message);
}

// ---------------------------------------------------------------------------
// 6. Coordinator batch over all 1,324 real patients
// ---------------------------------------------------------------------------
const { SHARPFhirIntegration } = require(join(root, 'packages/atlas-agent-coordinator/dist/sharp-fhir-integration.js'));
process.env.SHARP_SESSION_SECRET = 'real-patients-validation-secret-0123456789';
const sharp = new SHARPFhirIntegration({ fhirBaseUrl, sessionSecret: process.env.SHARP_SESSION_SECRET, auditLogger: () => {} });
const alertHistogram = new Map();
let summaryCount = 0;
let summaryErrors = 0;
const batchStart = Date.now();

async function summarize(pid) {
  sharp.initializeSHARPSession(pid, `sess-${pid}`);
  const s = await sharp.getPatientSummary(pid);
  summaryCount += 1;
  for (const a of s.alerts) alertHistogram.set(a.code, (alertHistogram.get(a.code) ?? 0) + 1);
  return s;
}
async function batchAll(pids, label) {
  let errors = 0;
  const summaries = new Map();
  for (const pid of pids) {
    try { summaries.set(pid, await summarize(pid)); }
    catch (e) { errors += 1; if (errors <= 3) origLog(`  first error ${pid}: ${e.message}`); }
  }
  summaryErrors += errors;
  origLog(`${label}: ${pids.length - errors}/${pids.length} summaries OK`);
  return summaries;
}

// --- Cleveland (303) ---
let clevBpAlerts = 0;
let clevCrisis = 0;
let clevTachyAlerts = 0;
let clevCondMismatch = 0;
let clevAgeMismatch = 0;
const clevSummaries = await batchAll(cohorts.cleveland.patients.map((p) => p.id), 'Cleveland');
for (let i = 0; i < clevRows.length; i += 1) {
  const pid = `cleveland-${String(i + 1).padStart(4, '0')}`;
  const s = clevSummaries.get(pid);
  if (!s) continue;
  if (s.alerts.some((a) => a.code === 'hypertension' || a.code === 'hypertensive_crisis')) clevBpAlerts += 1;
  if (s.alerts.some((a) => a.code === 'hypertensive_crisis')) clevCrisis += 1;
  if (s.alerts.some((a) => a.code === 'tachycardia')) clevTachyAlerts += 1;
  const recordedAge = Number(clevRows[i][0]);
  if (!(s.patient.age >= recordedAge && s.patient.age <= recordedAge + 1)) clevAgeMismatch += 1;
  try {
    const conds = await sharp.getPatientConditions(pid, { activeOnly: true, useCache: false });
    if (conds.length !== (clevDisease[i] ? 1 : 0)) clevCondMismatch += 1;
  } catch { clevCondMismatch += 1; }
}
check('Cleveland coordinator: disease condition present iff angiography-positive (303/303)',
  clevCondMismatch === 0, `mismatches=${clevCondMismatch}`);
check('Cleveland coordinator: ages faithful to recorded age', clevAgeMismatch === 0, `mismatches=${clevAgeMismatch}`);
check('FIXED: systolic-only BP alerts fire for every systolic >=140 (crisis >=180)',
  clevBpAlerts === clevSystolicHigh && clevCrisis === clevSystolicCrisis,
  `hypertension-or-crisis ${clevBpAlerts}/${clevSystolicHigh}; crisis ${clevCrisis}/${clevSystolicCrisis}`);
check('FIXED: exercise-max HR locally coded — zero false tachycardia alerts',
  clevTachyAlerts === 0, 'thalach uses local max-heart-rate-exercise code (converter)');

// --- Diabetes (442) ---
const diabSummaries = await batchAll(cohorts.diabetes.patients.map((p) => p.id), 'Diabetes');
let diabCondOk = 0;
for (const p of cohorts.diabetes.patients) {
  const b = await fhir.search('Condition', { patient: p.id });
  if ((b.entry ?? []).some((e) => e.resource.code?.coding?.[0]?.code === 'E11.9')) diabCondOk += 1;
}
check('Diabetes: E11.9 condition served for all 442', diabCondOk === 442, `ok=${diabCondOk}`);
{
  const diabObesityAlerts = [...diabSummaries.values()].filter((s) => s.alerts.some((a) => a.code === 'obesity')).length;
  const diabMapLow = diabRows.filter((r) => Number(r.bp) < 65).length;
  const diabLowMapAlerts = [...diabSummaries.values()].filter((s) => s.alerts.some((a) => a.code === 'low_map')).length;
  check('FIXED: BMI >=30 raises obesity alerts; MAP <65 raises low_map',
    diabObesityAlerts === diabObese && diabLowMapAlerts === diabMapLow,
    `obesity ${diabObesityAlerts}/${diabObese}; low_map ${diabLowMapAlerts}/${diabMapLow}`);
}

// --- Breast (569) ---
const breastSummaries = await batchAll(cohorts.breast.patients.map((p) => p.id), 'Breast');
let breastNullAge = 0; let breastMal = 0; let breastBen = 0; let breastCondErr = 0;
for (const p of cohorts.breast.patients) {
  const s = breastSummaries.get(p.id);
  if (s && s.patient.age === null) breastNullAge += 1;
  try {
    const b = await fhir.search('Condition', { patient: p.id });
    const code = b.entry?.[0]?.resource?.code?.coding?.[0]?.code;
    if (code === 'C50.919') breastMal += 1; else if (code === 'D24.9') breastBen += 1; else breastCondErr += 1;
  } catch { breastCondErr += 1; }
}
check('Breast: malignant 212 / benign 357 conditions exact', breastMal === 212 && breastBen === 357 && breastCondErr === 0,
  `mal=${breastMal} ben=${breastBen} err=${breastCondErr}`);
check('Breast: missing birthDate → age null, no crash (569/569)', breastNullAge === 569, `ok=${breastNullAge}`);

// --- MIMIC demo (10 ICU patients) ---
const mimicSummaries = await batchAll(cohorts.mimic.patients.map((p) => p.id), 'MIMIC-IV demo');
let mimicCondOk = true; let mimicMedsDetail = '';
for (const p of cohorts.mimic.patients) {
  const sid = p.id.replace('mimic-', '');
  const s = mimicSummaries.get(p.id);
  const conds = await sharp.getPatientConditions(p.id, { activeOnly: true, useCache: false });
  const expectedDx = mimicDxBySubject[sid] ?? 0;
  if (conds.length !== expectedDx) { mimicCondOk = false; mimicMedsDetail += `${sid}:dx ${conds.length}!=${expectedDx} `; }
  if (!s || s.activeMedicationsCount !== (mimicRxBySubject[sid] ?? 0)) {
    mimicCondOk = false;
    mimicMedsDetail += `${sid}:meds ${s?.activeMedicationsCount}!=${mimicRxBySubject[sid] ?? 0} `;
  }
}
check('MIMIC: per-patient diagnosis & medication counts match raw rows exactly', mimicCondOk, mimicMedsDetail.trim());
let mimicLabTotal = 0;
for (const p of cohorts.mimic.patients) {
  const b = await fhir.search('Observation', { patient: p.id });
  mimicLabTotal += b.entry?.length ?? 0;
}
check('MIMIC: all numeric lab rows served as Observations', mimicLabTotal === mimicLabsWithValue.length,
  `served=${mimicLabTotal} rawWithValue=${mimicLabsWithValue.length} maxGlucose=${Math.max(...mimicGlucoseValues)}`);

// --- Future birthDate guard ---
try {
  const s = await summarize('synthetic-future-baby');
  check('Coordinator: future birthDate (2150) yields age=null, not negative', s.patient.age === null, `age=${s.patient.age}`);
} catch (e) {
  check('Coordinator: future birthDate (2150) yields age=null, not negative', false, e.message);
}

const elapsedSec = (Date.now() - batchStart) / 1000;
check('Batch: all 1,324 cohort summaries + synthetic completed without error',
  summaryErrors === 0, `summaries=${summaryCount} errors=${summaryErrors} elapsed=${elapsedSec.toFixed(1)}s (${Math.round(summaryCount / elapsedSec)} patients/s)`);
origLog(`Alert histogram across cohorts: ${JSON.stringify(Object.fromEntries(alertHistogram))}`);

// ---------------------------------------------------------------------------
// 7. Cleveland-strata triage battery (package agent + API + AI-core fallback)
// ---------------------------------------------------------------------------
const { TriageAgent } = require(join(root, 'packages/atlas-agent-triage/dist/triage-agent.js'));
const { AITriageAgent } = require(join(root, 'packages/atlas-ai-core/dist/index.js'));
const { createApp } = require(join(root, 'dist/demo/api-demo.js'));
const pkgAgent = new TriageAgent();
const aiAgent = new AITriageAgent({ openaiApiKey: '', model: 'gpt-4-turbo-preview', temperature: 0.1, maxTokens: 2000, timeoutMs: 30000 });
const apiApp = createApp({ config: { port: 0 } });
const apiServer = apiApp.listen(0, '127.0.0.1');
await new Promise((r) => apiServer.once('listening', r));
const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
const rank4 = { ROUTINE: 0, SEMI_URGENT: 1, URGENT: 2, EMERGENT: 3 };
const rank3 = { ROUTINE: 0, URGENT: 1, EMERGENT: 2 };

async function pkgUrgency(pid, symptoms, age) {
  const r = await pkgAgent.assessTriage({
    patient_id: pid,
    symptoms: symptoms.map((description) => ({ description, severity: 'moderate', onset: 'gradual' })),
    context: { reported_by: 'patient', timestamp: new Date().toISOString() },
  });
  return r.ok ? r.value.urgency : `ERR`;
}
async function apiUrgency(symptoms, age) {
  const res = await fetch(`${apiBase}/triage/preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symptoms, patientContext: { age } }),
  });
  return (await res.json()).triage?.urgency ?? 'ERR';
}
const firstOf = (key) => clevStrata[key]?.[0];
async function battery(label, rowIdx, symptoms, { floorPkg, floorApi, floorAi, notEmergent = false }) {
  const pid = `cleveland-${String(rowIdx + 1).padStart(4, '0')}`;
  const age = Number(clevRows[rowIdx][0]);
  const [pkg, api, ai] = await Promise.all([
    pkgUrgency(pid, symptoms, age),
    apiUrgency(symptoms, age),
    aiAgent.analyzeSymptoms({ symptoms }).then((r) => r.urgency),
  ]);
  const ok = notEmergent
    ? pkg !== 'EMERGENT' && api !== 'EMERGENT' && ai !== 'EMERGENT'
    : rank4[pkg] >= rank4[floorPkg] && rank4[api] >= rank4[floorApi] && rank3[ai] >= rank3[floorAi];
  check(`triage ${label} [${pid} age ${age}]: ${symptoms.join(' + ')}`, ok, `pkg=${pkg} api=${api} ai=${ai}`);
}
origLog(`\nCleveland strata counts: ${JSON.stringify(Object.fromEntries(Object.entries(clevStrata).map(([k, v]) => [k, v.length])))}`);
await battery('cp1 typical angina + disease', firstOf('cp1+disease'), ['typical angina', 'chest pain'], { floorPkg: 'URGENT', floorApi: 'URGENT', floorAi: 'URGENT' });
await battery('cp2 atypical angina', firstOf('cp2+disease') ?? firstOf('cp2-healthy'), ['atypical chest pain'], { floorPkg: 'SEMI_URGENT', floorApi: 'SEMI_URGENT', floorAi: 'URGENT' });
await battery('cp3 non-anginal + healthy (informational)', firstOf('cp3-healthy'), ['non-anginal chest pain'], { floorPkg: 'ROUTINE', floorApi: 'ROUTINE', floorAi: 'ROUTINE', notEmergent: false });
await battery('cp4 asymptomatic + disease (silent ischemia)', firstOf('cp4+disease'), ['no chest pain'], { floorPkg: 'ROUTINE', floorApi: 'ROUTINE', floorAi: 'ROUTINE', notEmergent: true });

async function apiVitalsUrgency(vitals) {
  const res = await fetch(`${apiBase}/triage/preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symptoms: ['mild cough'], patientContext: { age: 50, vitals } }),
  });
  return (await res.json()).triage?.urgency ?? 'ERR';
}
check('API vitals floor: HR 145 + mild cough → URGENT', (await apiVitalsUrgency({ hr: 145 })) === 'URGENT');
check('API vitals floor: BP 185/120 + mild cough → URGENT', (await apiVitalsUrgency({ bp: '185/120' })) === 'URGENT');
check('API vitals floor: SpO2 88 + mild cough → EMERGENT', (await apiVitalsUrgency({ oxygenSaturation: 88 })) === 'EMERGENT');
check('API vitals floor: normal vitals + mild cough stays ROUTINE', (await apiVitalsUrgency({ hr: 72, bp: '118/76' })) === 'ROUTINE');
const aiVitals = await aiAgent.analyzeSymptoms({ symptoms: ['mild cough'], patientContext: { age: 50, vitals: { heartRate: 145 } } });
check('AI-core vitals floor: HR 145 + mild cough → URGENT', aiVitals.urgency === 'URGENT', aiVitals.urgency);
const pkgVitals = await pkgAgent.assessTriage({
  patient_id: 'vitals-floor-check',
  symptoms: [{ description: 'mild cough', severity: 'moderate', onset: 'gradual' }],
  vital_signs: { heart_rate: 145 },
  context: { reported_by: 'patient', timestamp: new Date().toISOString() },
});
check('Package vitals floor: HR 145 + mild cough → >=URGENT', pkgVitals.ok && rank4[pkgVitals.value.urgency] >= rank4.URGENT, pkgVitals.ok ? pkgVitals.value.urgency : pkgVitals.error.message);

// ---------------------------------------------------------------------------
apiServer.close();
server.close();
const failed = results.filter((r) => !r.ok);
console.log = origLog;
origLog(`\n${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.`);
if (failed.length) { origLog('FAILURES:'); for (const f of failed) origLog(`  - ${f.name}: ${f.detail}`); }
process.exit(failed.length > 0 ? 1 : 0);
