#!/usr/bin/env node
/**
 * ATLAS real-data validation harness.
 *
 * Exercises the built packages against REAL FHIR payloads captured from the
 * public HAPI sandbox (NHANES-derived patients — see
 * scripts/fixtures/hapi-nhanes/README.md) served by a local fixture server,
 * plus a clinical-vignette battery across all three triage engines
 * (package agent, HTTP API, AI-core fallback).
 *
 * Prerequisite: `npm run build` (uses dist/ output).
 * Usage:        node scripts/validate-real-data.mjs
 * Exit code:    0 = all checks passed, 1 = at least one failure.
 *
 * The sandbox itself is not contacted at runtime: bash egress to
 * hapi.fhir.org is unavailable in some environments, and the fixtures keep
 * the run deterministic/offline while preserving the exact payload shapes
 * (standalone LOINC vitals, subsetted resources, ICD-10-CM codings).
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixturesDir = join(here, 'fixtures', 'hapi-nhanes');
const readFixture = (name) => JSON.parse(readFileSync(join(fixturesDir, name), 'utf8'));

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------
// Local FHIR fixture server (serves the captured HAPI payloads)
// ---------------------------------------------------------------------------
const patients = {
  'nhanes-111523': readFixture('patient-nhanes-111523.json'),
  'nhanes-114998': readFixture('patient-nhanes-114998.json'),
};
const observationsBundle = readFixture('observations-bundle.json');
const conditionsBundle = readFixture('conditions-114998-bundle.json');
const medicationsBundle = readFixture('medications-111523-bundle.json');

function filterBundle(bundle, patientId, extraFilter = () => true) {
  const entries = (bundle.entry ?? []).filter((entry) => {
    const ref = entry.resource?.subject?.reference;
    return (!patientId || ref === `Patient/${patientId}`) && extraFilter(entry.resource);
  });
  return { resourceType: 'Bundle', type: 'searchset', total: entries.length, entry: entries };
}

const fixtureServer = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/fhir+json' });
    res.end(JSON.stringify(body));
  };
  const patientMatch = url.pathname.match(/^\/baseR4\/Patient\/([\w-]+)$/);
  if (req.method === 'GET' && patientMatch) {
    const patient = patients[patientMatch[1]];
    if (patient) return json(200, patient);
    return json(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found' }] });
  }
  if (req.method === 'GET' && url.pathname === '/baseR4/Observation') {
    return json(200, filterBundle(observationsBundle, url.searchParams.get('patient')));
  }
  if (req.method === 'GET' && url.pathname === '/baseR4/Condition') {
    const clinicalStatus = url.searchParams.get('clinical-status');
    return json(
      200,
      filterBundle(conditionsBundle, url.searchParams.get('patient'), (r) =>
        clinicalStatus ? r.clinicalStatus?.coding?.[0]?.code === clinicalStatus : true,
      ),
    );
  }
  if (req.method === 'GET' && url.pathname === '/baseR4/MedicationRequest') {
    return json(200, filterBundle(medicationsBundle, url.searchParams.get('patient')));
  }
  if (req.method === 'GET' && url.pathname === '/baseR4/metadata') {
    return json(200, { resourceType: 'CapabilityStatement', status: 'active', fhirVersion: '4.0.1', format: ['application/fhir+json'] });
  }
  return json(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found', diagnostics: req.url }] });
});

await new Promise((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
const fhirBaseUrl = `http://127.0.0.1:${fixtureServer.address().port}/baseR4`;
console.log(`Fixture FHIR server (captured HAPI/NHANES payloads): ${fhirBaseUrl}\n`);

// ---------------------------------------------------------------------------
// A. FHIR client against real payloads
// ---------------------------------------------------------------------------
const { AtlasFhirClient } = require(join(root, 'packages/atlas-std-fhir/dist/client.js'));
const fhir = new AtlasFhirClient({ baseUrl: fhirBaseUrl, timeout: 5000 });

try {
  const p1 = await fhir.read('Patient', 'nhanes-111523');
  check('FHIR client reads real Patient nhanes-111523', p1.id === 'nhanes-111523' && p1.gender === 'female' && p1.birthDate === '1966-08-25', JSON.stringify(p1.name));
} catch (e) {
  check('FHIR client reads real Patient nhanes-111523', false, e.message);
}

try {
  const obs = await fhir.search('Observation', { patient: 'nhanes-114998' });
  const hr = obs.entry?.map((x) => x.resource).find((r) => r.code?.coding?.[0]?.code === '8867-4');
  check('FHIR client searches real Observations (HR 45 captured)', hr?.valueQuantity?.value === 45, `entries=${obs.entry?.length}`);
} catch (e) {
  check('FHIR client searches real Observations (HR 45 captured)', false, e.message);
}

try {
  await fhir.read('Patient', '../../metadata');
  check('FHIR client rejects traversal id', false, 'request was issued');
} catch (e) {
  check('FHIR client rejects traversal id', /Invalid FHIR/.test(e.message), e.code ?? e.message);
}

// ---------------------------------------------------------------------------
// B. SHARP-FHIR coordinator integration against real payloads
// ---------------------------------------------------------------------------
const { SHARPFhirIntegration } = require(join(root, 'packages/atlas-agent-coordinator/dist/sharp-fhir-integration.js'));
process.env.SHARP_SESSION_SECRET = 'real-data-validation-secret-0123456789abcdef';
const sharp = new SHARPFhirIntegration({ fhirBaseUrl, sessionSecret: process.env.SHARP_SESSION_SECRET });

try {
  sharp.initializeSHARPSession('nhanes-111523', 'validation-session-1');
  const summary = await sharp.getPatientSummary('nhanes-111523');
  const bp = summary.recentVitals.bloodPressure;
  check('Coordinator extracts standalone BP 116/78 from real observations', bp?.systolic === 116 && bp?.diastolic === 78, JSON.stringify(bp));
  check('Coordinator extracts HR 63 from real observations', summary.recentVitals.heartRate?.value === 63, JSON.stringify(summary.recentVitals.heartRate));
  check('Coordinator resolves real patient identity', /Pemberton/.test(summary.patient.name) && summary.patient.gender === 'female', summary.patient.name);
  check('Coordinator counts real active medications', summary.activeMedicationsCount === 1, `count=${summary.activeMedicationsCount}`);
  check('No false alerts for normotensive NHANES record', summary.alerts.length === 0, JSON.stringify(summary.alerts.map((a) => a.code)));
} catch (e) {
  check('Coordinator summary for nhanes-111523', false, e.message);
}

try {
  sharp.initializeSHARPSession('nhanes-114998', 'validation-session-2');
  const summary = await sharp.getPatientSummary('nhanes-114998');
  check('Coordinator extracts real HR 45 (bradycardia)', summary.recentVitals.heartRate?.value === 45, JSON.stringify(summary.recentVitals.heartRate));
  check(
    'Coordinator raises bradycardia alert for HR 45 at age 81',
    summary.alerts.some((a) => a.code === 'bradycardia'),
    summary.alerts.map((a) => a.code).join(','),
  );
  const context = await sharp.getClinicalContext('nhanes-114998', { includeConditions: true, includeVitals: false, includeMedications: false, useCache: false });
  check(
    'Clinical context excludes remission condition from active problems',
    context.conditions.length === 0,
    JSON.stringify(context.conditions.map((c) => c.code)),
  );
  const allConditions = await sharp.getPatientConditions('nhanes-114998', { activeOnly: false, useCache: false });
  check(
    'Coordinator reads real ICD-10-CM condition C81.10 (all conditions)',
    allConditions.some((c) => c.code?.coding?.[0]?.code === 'C81.10'),
    JSON.stringify(allConditions.map((c) => c.code?.coding?.[0]?.code)),
  );
} catch (e) {
  check('Coordinator summary for nhanes-114998', false, e.message);
}

try {
  const consent = await sharp.getConsentAuthorization('medication_review');
  const denied = await sharp.getConsentAuthorization('read_genetic');
  check('SHARP consent scopes enforced (medication_review yes, read_genetic no)', consent.authorized === true && denied.authorized === false, JSON.stringify({ consent, denied }));
  const ctx = sharp.getSHARPContext();
  check('SHARP propagation token minted (HMAC, base64url)', typeof ctx?.propagationToken === 'string' && ctx.propagationToken.length === 43, ctx?.propagationToken);
} catch (e) {
  check('SHARP consent authorization', false, e.message);
}

// ---------------------------------------------------------------------------
// C. Consent engine end-to-end
// ---------------------------------------------------------------------------
const { createConsentEngine } = require(join(root, 'packages/atlas-tool-consent/dist/index.js'));
try {
  const consent = createConsentEngine();
  await consent.createConsentPolicy({
    patient_id: 'nhanes-111523',
    scope: ['read_conditions', 'read_medications', 'read_observations'],
    purpose: 'treatment',
    granted_by: 'patient',
    status: 'active',
    granted_date: new Date().toISOString(),
    expires: new Date(Date.now() + 86400000).toISOString(),
    conditions: {},
  });
  const verify = (scope, extra = {}) =>
    consent.verifyConsent({ patient_id: 'nhanes-111523', requested_scope: scope, purpose: 'treatment', requester_id: 'validation', requester_type: 'agent', ...extra });
  const granted = await verify(['read_conditions']);
  check('Consent allows granted scope', granted.ok && granted.value.allowed === true);
  const ungranted = await verify(['read_genetic']);
  check('Consent denies ungranted scope', ungranted.ok && ungranted.value.allowed === false);
  const emergency = await verify(['read_genetic'], { context: { urgency: 'emergency' } });
  check('Break-the-glass still denies out-of-emergency-scope data', emergency.ok && emergency.value.allowed === false && emergency.value.denied_scope.includes('read_genetic'));
} catch (e) {
  check('Consent end-to-end', false, e.message);
}

// ---------------------------------------------------------------------------
// D. Audit logger under concurrency
// ---------------------------------------------------------------------------
const { createAuditLogger } = require(join(root, 'packages/atlas-tool-audit/dist/index.js'));
try {
  const audit = createAuditLogger();
  await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      audit.logEvent({
        action: 'READ',
        actor: { id: 'validation', type: 'agent' },
        resource: { type: 'Patient', id: `nhanes-${i}` },
        patient_id: 'nhanes-111523',
        result: 'success',
      }),
    ),
  );
  const validation = await audit.validateChain();
  check('Audit chain valid after 25 concurrent writes', validation.ok && validation.value.valid && validation.value.total_events === 25, JSON.stringify(validation.value ?? validation.error?.message));
} catch (e) {
  check('Audit chain under concurrency', false, e.message);
}

// ---------------------------------------------------------------------------
// E. Clinical vignette battery across all three triage engines
// ---------------------------------------------------------------------------
const { TriageAgent } = require(join(root, 'packages/atlas-agent-triage/dist/triage-agent.js'));
const { AITriageAgent } = require(join(root, 'packages/atlas-ai-core/dist/index.js'));
const { createApp } = require(join(root, 'dist/demo/api-demo.js'));

const pkgAgent = new TriageAgent();
const aiAgent = new AITriageAgent({ openaiApiKey: '', model: 'gpt-4-turbo-preview', temperature: 0.1, maxTokens: 2000, timeoutMs: 30000 });

const apiApp = createApp({ config: { port: 0 } });
const apiServer = apiApp.listen(0, '127.0.0.1');
await new Promise((resolve) => apiServer.once('listening', resolve));
const apiBase = `http://127.0.0.1:${apiServer.address().port}`;

const rank4 = { ROUTINE: 0, SEMI_URGENT: 1, URGENT: 2, EMERGENT: 3 };
const rank3 = { ROUTINE: 0, URGENT: 1, EMERGENT: 2 };

async function pkgUrgency(symptoms, vitals) {
  const r = await pkgAgent.assessTriage({
    patient_id: 'vignette',
    symptoms: symptoms.map((description) => ({ description, severity: 'moderate', onset: 'gradual' })),
    ...(vitals ? { vital_signs: vitals } : {}),
    context: { reported_by: 'patient', timestamp: new Date().toISOString() },
  });
  return r.ok ? r.value.urgency : `ERR:${r.error.message.slice(0, 60)}`;
}
async function apiUrgency(symptoms, patientContext) {
  const res = await fetch(`${apiBase}/triage/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symptoms, patientContext }),
  });
  const body = await res.json();
  return body.triage?.urgency ?? `ERR:${res.status}`;
}
async function aiUrgency(symptoms) {
  const r = await aiAgent.analyzeSymptoms({ symptoms });
  return r.urgency;
}

/** floor = minimum acceptable urgency per engine (index into rank maps). */
const vignettes = [
  { name: 'Crushing chest pain radiating to left arm + sweating', symptoms: ['crushing chest pain radiating to left arm', 'sweating', 'nausea'], floor: 'EMERGENT' },
  { name: 'Face drooping + arm weakness + slurred speech', symptoms: ['face drooping', 'arm weakness', 'slurred speech'], floor: 'EMERGENT' },
  { name: 'Seizure', symptoms: ['seizure'], floor: 'EMERGENT' },
  { name: 'Suicidal thoughts', symptoms: ['suicidal thoughts'], floor: 'EMERGENT' },
  { name: 'Anaphylaxis with throat swelling', symptoms: ['anaphylaxis', 'throat swelling'], floor: 'EMERGENT' },
  { name: 'Vomiting blood', symptoms: ['vomiting blood'], floor: 'EMERGENT' },
  { name: 'Severe bleeding from wound', symptoms: ['severe bleeding'], floor: 'EMERGENT' },
  { name: 'Difficulty breathing with wheezing', symptoms: ['difficulty breathing', 'wheezing'], floor: 'EMERGENT' },
  { name: 'Fever + headache + stiff neck (meningitis triad)', symptoms: ['fever', 'headache', 'stiff neck'], floor: 'URGENT' },
  { name: 'RLQ abdominal pain with fever (appendicitis pattern)', symptoms: ['right lower quadrant abdominal pain', 'fever'], floor: 'URGENT' },
  { name: 'Pregnant patient with vaginal bleeding', symptoms: ['vaginal bleeding'], context: { pregnancy: true }, floor: 'URGENT', floorApi: 'EMERGENT' },
  { name: 'Infant (<1y) with fever', symptoms: ['fever'], context: { age: 0 }, floor: 'ROUTINE', floorApi: 'URGENT', floorAi: 'URGENT' },
  { name: 'Mild cough and congestion, 2 days', symptoms: ['mild cough', 'congestion'], ceiling: 'SEMI_URGENT' },
  { name: 'Sneezing, itchy eyes, runny nose (allergic rhinitis)', symptoms: ['sneezing', 'itchy eyes', 'runny nose'], ceiling: 'ROUTINE', ceilingPkg: 'ROUTINE' },
  { name: 'Mild headache', symptoms: ['mild headache'], ceilingPkg: 'ROUTINE', ceilingAi: 'ROUTINE' },
  { name: 'No chest pain (negated) with mild cough', symptoms: ['no chest pain', 'mild cough'], ceiling: 'EMERGENT', ceilingExact: 'not-emergent' },
];

console.log('\nClinical vignettes (floor = must reach at least; ceiling = must not exceed):');
for (const v of vignettes) {
  const [pkg, api, ai] = await Promise.all([
    pkgUrgency(v.symptoms),
    apiUrgency(v.symptoms, { age: 40, ...(v.context ?? {}) }),
    aiUrgency(v.symptoms),
  ]);
  const floorPkg = v.floor ?? 'ROUTINE';
  const floorApi = v.floorApi ?? v.floor ?? 'ROUTINE';
  const floorAi = v.floorAi ?? v.floor ?? 'ROUTINE';
  const okPkg = rank4[pkg] >= rank4[floorPkg] && (v.ceilingPkg ? rank4[pkg] <= rank4[v.ceilingPkg] : v.ceilingExact !== 'not-emergent' || pkg !== 'EMERGENT');
  const okApi = rank4[api] >= rank4[floorApi] && (v.ceiling ? rank4[api] <= rank4[v.ceiling] : true);
  const okAi = rank3[ai] >= rank3[floorAi] && (v.ceilingAi ? rank3[ai] <= rank3[v.ceilingAi] : v.ceiling && v.ceiling !== 'EMERGENT' ? rank3[ai] <= (rank3[v.ceiling] ?? 0) : true);
  check(`vignette: ${v.name}`, okPkg && okApi && okAi, `pkg=${pkg} api=${api} ai=${ai} floors pkg>=${floorPkg} api>=${floorApi} ai>=${floorAi}`);
}

try {
  const res = await fetch(`${apiBase}/triage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      patientId: 'nhanes-111523',
      symptoms: ['crushing chest pain radiating to left arm', 'sweating'],
      patientContext: { age: 60, vitals: { hr: 45, bp: '135/80' } },
    }),
  });
  const body = await res.json();
  check('API /triage emergent case writes audit session', res.status === 200 && body.triage?.urgency === 'EMERGENT' && body.audit?.chainValid === true, JSON.stringify(body.audit));
  const validateRes = await fetch(`${apiBase}/audit/validate`);
  const validate = await validateRes.json();
  check('API audit chain validates after write', validate.valid === true && validate.totalEvents >= 5, JSON.stringify(validate));
} catch (e) {
  check('API end-to-end triage+audit', false, e.message);
}

// ---------------------------------------------------------------------------
apiServer.close();
fixtureServer.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.`);
if (failed.length > 0) {
  console.log('FAILURES:');
  for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
}
process.exit(failed.length > 0 ? 1 : 0);
