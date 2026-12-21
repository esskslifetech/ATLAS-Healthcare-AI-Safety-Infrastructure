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
