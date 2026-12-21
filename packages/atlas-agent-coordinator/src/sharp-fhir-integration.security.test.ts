import { SHARPFhirIntegration } from './sharp-fhir-integration';

/**
 * Security regression tests for the SHARP-FHIR coordinator adapter.
 *
 * Encodes the confirmed token-disclosure bug: getFHIRAuthorization used to
 * return the raw FHIR bearer token even when the requested scope was NOT
 * granted (authorized:false), handing a usable credential to any caller
 * probing with an ungranted scope. Denials must carry no token.
 */
describe('SHARPFhirIntegration.getFHIRAuthorization token disclosure', () => {
  const makeIntegration = () =>
    new SHARPFhirIntegration({
      fhirBaseUrl: 'http://127.0.0.1:9/baseR4', // never contacted by these tests
      sessionSecret: 'coordinator-security-test-secret-0123456789',
    });

  it('denies without a session and discloses no token', async () => {
    const integration = makeIntegration();
    const result = await integration.getFHIRAuthorization('read');
    expect(result.authorized).toBe(false);
    expect(result.token).toBeUndefined();
  });

  it('returns the token only for a granted scope', async () => {
    const integration = makeIntegration();
    integration.initializeSHARPSession('patient-1', 'session-1');

    const granted = await integration.getFHIRAuthorization('read');
    expect(granted.authorized).toBe(true);
    expect(typeof granted.token).toBe('string');
    expect(granted.token).toMatch(/^fhir\./);

    const grantedSearch = await integration.getFHIRAuthorization('search');
    expect(grantedSearch.authorized).toBe(true);
    expect(grantedSearch.token).toBe(granted.token);
  });

  it('REGRESSION: ungranted scope is denied and leaks no token', async () => {
    const integration = makeIntegration();
    integration.initializeSHARPSession('patient-1', 'session-1');

    for (const scope of ['write', 'delete', 'read_genetic', '']) {
      const denied = await integration.getFHIRAuthorization(scope);
      expect(denied.authorized).toBe(false);
      expect(denied.token).toBeUndefined();
    }
  });

  it('denies and discloses nothing when the session has no FHIR scopes', async () => {
    const integration = makeIntegration();
    integration.initializeSHARPSession('patient-1', 'session-1', [], ['treatment']);

    const result = await integration.getFHIRAuthorization('read');
    expect(result.authorized).toBe(false);
    expect(result.token).toBeUndefined();
  });

  it('enforces scopes end-to-end: read requires the read FHIR scope', async () => {
    const integration = makeIntegration();
    // Session granted only 'search' — getPatientData requires 'read' and
    // must fail closed before any network call.
    integration.initializeSHARPSession('patient-1', 'session-1', ['search'], ['treatment']);

    await expect(integration.getPatientData('patient-1')).rejects.toThrow(/not authorized/i);
  });
});

/**
 * Regression tests for calculateAge: date-shifted research extracts (e.g.
 * MIMIC demo years 2150+) produce future birthDates; age must be null
 * there, never a negative number.
 */
describe('SHARPFhirIntegration patient age derivation', () => {
  const makeIntegrationWithPatients = (patients: Record<string, unknown>) =>
    new SHARPFhirIntegration({
      fhirBaseUrl: 'http://127.0.0.1:9/baseR4', // gateway is faked; never contacted
      sessionSecret: 'coordinator-age-test-secret-0123456789',
      gateway: {
        readPatient: async (patientId: string) => patients[patientId],
        searchObservations: async () => [],
        searchMedicationRequests: async () => [],
        searchConditions: async () => [],
      },
    });

  it('returns null age for a future birthDate instead of a negative age', async () => {
    const integration = makeIntegrationWithPatients({
      'future-patient': { id: 'future-patient', resourceType: 'Patient', gender: 'female', birthDate: '2150-01-01' },
    });
    integration.initializeSHARPSession('future-patient', 'session-1');
    const summary = await integration.getPatientSummary('future-patient');
    expect(summary.patient.age).toBeNull();
  });

  it('computes a correct age for an ordinary past birthDate', async () => {
    const integration = makeIntegrationWithPatients({
      'past-patient': { id: 'past-patient', resourceType: 'Patient', gender: 'male', birthDate: '1990-01-01' },
    });
    integration.initializeSHARPSession('past-patient', 'session-1');
    const summary = await integration.getPatientSummary('past-patient');
    expect(summary.patient.age).toBe(new Date().getUTCFullYear() - 1990);
  });

  it('returns null age when birthDate is absent', async () => {
    const integration = makeIntegrationWithPatients({
      'dateless-patient': { id: 'dateless-patient', resourceType: 'Patient', gender: 'female' },
    });
    integration.initializeSHARPSession('dateless-patient', 'session-1');
    const summary = await integration.getPatientSummary('dateless-patient');
    expect(summary.patient.age).toBeNull();
  });
});

/**
 * Vitals extraction from partial/real-world observations (regressions found
 * via the real-patient cohorts: systolic-only BP recorded no alert, and
 * BMI/MAP observations were silently dropped by extractVitals).
 */
describe('SHARPFhirIntegration vitals from partial observations', () => {
  const obs = (id: string, code: string, value: number, unit: string) => ({
    id,
    resourceType: 'Observation',
    status: 'final',
    code: { coding: [{ system: 'http://loinc.org', code }] },
    valueQuantity: { value, unit },
  });
  const panelObs = (id: string, components: ReadonlyArray<readonly [string, number]>) => ({
    id,
    resourceType: 'Observation',
    status: 'final',
    code: { coding: [{ system: 'http://loinc.org', code: '85354-9', display: 'Blood pressure panel' }] },
    component: components.map(([code, value]) => ({
      code: { coding: [{ system: 'http://loinc.org', code }] },
      valueQuantity: { value, unit: 'mm[Hg]' },
    })),
  });
  const makeIntegration = (observationsByPatient: Record<string, unknown[]>) =>
    new SHARPFhirIntegration({
      fhirBaseUrl: 'http://127.0.0.1:9/baseR4',
      sessionSecret: 'coordinator-vitals-test-secret-0123456789',
      gateway: {
        readPatient: async (patientId: string) => ({
          id: patientId,
          resourceType: 'Patient',
          gender: 'female',
          birthDate: '1990-01-01',
        }),
        searchObservations: async (params: { patient?: string }) =>
          observationsByPatient[params.patient ?? ''] ?? [],
        searchMedicationRequests: async () => [],
        searchConditions: async () => [],
      },
    });
  const summarize = async (
    integration: SHARPFhirIntegration,
    patientId: string,
  ) => {
    integration.initializeSHARPSession(patientId, `sess-${patientId}`);
    return integration.getPatientSummary(patientId);
  };
  const codesOf = (summary: Awaited<ReturnType<typeof summarize>>) =>
    summary.alerts.map((a) => a.code);

  it('alerts hypertensive_crisis for systolic-only BP >= 180 (no diastolic in source)', async () => {
    const integration = makeIntegration({ p1: [obs('o1', '8480-6', 185, 'mm[Hg]')] });
    const summary = await summarize(integration, 'p1');
    expect(summary.recentVitals.bloodPressure?.systolic).toBe(185);
    expect(summary.recentVitals.bloodPressure?.diastolic).toBeUndefined();
    expect(codesOf(summary)).toContain('hypertensive_crisis');
  });

  it('alerts hypertension for systolic-only BP >= 140', async () => {
    const integration = makeIntegration({ p1: [obs('o1', '8480-6', 150, 'mm[Hg]')] });
    const summary = await summarize(integration, 'p1');
    expect(codesOf(summary)).toContain('hypertension');
    expect(summary.alerts.find((a) => a.code === 'hypertension')?.message).toContain('150 mm[Hg] systolic');
  });

  it('alerts hypertension for diastolic-only BP >= 90', async () => {
    const integration = makeIntegration({ p1: [obs('o1', '8462-4', 95, 'mm[Hg]')] });
    const summary = await summarize(integration, 'p1');
    expect(summary.recentVitals.bloodPressure?.diastolic).toBe(95);
    expect(codesOf(summary)).toContain('hypertension');
  });

  it('alerts from a BP panel carrying only the systolic component', async () => {
    const integration = makeIntegration({ p1: [panelObs('o1', [['8480-6', 160]])] });
    const summary = await summarize(integration, 'p1');
    expect(summary.recentVitals.bloodPressure?.systolic).toBe(160);
    expect(codesOf(summary)).toContain('hypertension');
  });

  it('extracts BMI and alerts obesity / underweight at the thresholds', async () => {
    const integration = makeIntegration({
      obese: [obs('o1', '39156-5', 34.5, 'kg/m2')],
      thin: [obs('o1', '39156-5', 17.1, 'kg/m2')],
    });
    const obeseSummary = await summarize(integration, 'obese');
    expect(obeseSummary.recentVitals.bmi?.value).toBe(34.5);
    expect(codesOf(obeseSummary)).toContain('obesity');

    const thinSummary = await summarize(integration, 'thin');
    expect(codesOf(thinSummary)).toContain('underweight');
  });

  it('alerts critically on low mean arterial pressure (< 65)', async () => {
    const integration = makeIntegration({ p1: [obs('o1', '8478-3', 58, 'mm[Hg]')] });
    const summary = await summarize(integration, 'p1');
    expect(summary.recentVitals.meanArterialPressure?.value).toBe(58);
    const alert = summary.alerts.find((a) => a.code === 'low_map');
    expect(alert?.severity).toBe('critical');
  });

  it('produces no alerts for a fully normal vitals set (control)', async () => {
    const integration = makeIntegration({
      p1: [
        obs('o1', '8867-4', 72, '/min'),
        panelObs('o2', [
          ['8480-6', 118],
          ['8462-4', 76],
        ]),
        obs('o3', '39156-5', 23.4, 'kg/m2'),
        obs('o4', '8478-3', 88, 'mm[Hg]'),
      ],
    });
    const summary = await summarize(integration, 'p1');
    expect(summary.recentVitals.bloodPressure).toMatchObject({ systolic: 118, diastolic: 76 });
    expect(summary.alerts).toEqual([]);
  });
});
