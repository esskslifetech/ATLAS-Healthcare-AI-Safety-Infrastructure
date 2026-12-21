import { ConsentEngine, createConsentEngine } from './consent-engine';

const policy = (patientId: string, scope: string[], extra: Record<string, unknown> = {}) => ({
  patient_id: patientId,
  scope,
  purpose: 'treatment' as const,
  granted_by: 'patient' as const,
  status: 'active' as const,
  granted_date: new Date().toISOString(),
  expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  conditions: {},
  ...extra,
});

const verify = (
  engine: ReturnType<typeof createConsentEngine>,
  patientId: string,
  requestedScope: string[],
  extra: Record<string, unknown> = {},
) =>
  engine.verifyConsent({
    patient_id: patientId,
    requested_scope: requestedScope as any,
    purpose: 'treatment' as any,
    requester_id: 'agent-1',
    requester_type: 'agent',
    ...extra,
  } as any);

describe('atlas-tool-consent security regressions', () => {
  it('break-the-glass denies scopes outside the emergency set (regression: allowed=true for read_genetic)', async () => {
    const consent = createConsentEngine();
    const result = await verify(consent, 'p-1', ['read_genetic', 'read_conditions'], {
      context: { urgency: 'emergency' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.allowed).toBe(false);
    expect(result.value.granted_scope).toEqual(['read_conditions']);
    expect(result.value.denied_scope).toEqual(['read_genetic']);
  });

  it('break-the-glass still allows in-scope emergency access without a policy', async () => {
    const consent = createConsentEngine();
    const result = await verify(consent, 'p-1', ['read_conditions'], {
      context: { urgency: 'emergency' },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.allowed).toBe(true);
    expect(result.value.emergency_override).toBe(true);
  });

  it('denies when granular fields exceed the grant (regression: allowed=true with denied fields)', async () => {
    const consent = createConsentEngine();
    await consent.createConsentPolicy(
      policy('p-1', ['read_conditions'], { granular_fields: ['read_conditions.code'] }) as any,
    );
    const result = await verify(consent, 'p-1', ['read_conditions'], {
      requested_fields: ['read_conditions.code', 'read_conditions.patient_ssn'],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.allowed).toBe(false);
    expect(result.value.fields_denied).toEqual(['read_conditions.patient_ssn']);
  });

  it('returned policy objects cannot widen stored scopes (regression: reference mutation escalated privilege)', async () => {
    const consent = createConsentEngine();
    const created = await consent.createConsentPolicy(policy('p-1', ['read_conditions']) as any);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    (created.value.scope as string[]).push('read_genetic');
    (created.value as any).status = 'active';

    const result = await verify(consent, 'p-1', ['read_genetic']);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.allowed).toBe(false);
  });

  it.each([true, false])(
    'grants via a second active policy regardless of cache state (cache=%s; regression: first-policy-wins)',
    async (enableCache) => {
      const consent = new ConsentEngine(undefined, { enableCache });
      await consent.createConsentPolicy(policy('p-1', ['read_conditions']) as any);
      await consent.createConsentPolicy(policy('p-1', ['read_genetic']) as any);

      const genetic = await verify(consent, 'p-1', ['read_genetic']);
      const conditions = await verify(consent, 'p-1', ['read_conditions']);
      expect(genetic.ok && genetic.value.allowed).toBe(true);
      expect(conditions.ok && conditions.value.allowed).toBe(true);
    },
  );
});
