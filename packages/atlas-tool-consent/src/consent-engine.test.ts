import { createConsentEngine } from './index';

describe('atlas-tool-consent: HIPAA consent lifecycle', () => {
  const engine = () => createConsentEngine();

  const basePolicy = (patientId: string) => ({
    patient_id: patientId,
    scope: ['read_conditions', 'read_medications'] as ('read_conditions' | 'read_medications')[],
    purpose: 'treatment' as const,
    granted_by: 'patient' as const,
    status: 'active' as const,
    granted_date: new Date().toISOString(),
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    conditions: {},
  });

  const verify = (e: ReturnType<typeof createConsentEngine>, patientId: string, scope: string[], purpose = 'treatment') =>
    e.verifyConsent({
      patient_id: patientId,
      requested_scope: scope as any,
      purpose: purpose as any,
      requester_id: 'agent-1',
      requester_type: 'agent',
    });

  it('creates a policy and allows a granted scope', async () => {
    const consent = engine();
    const created = await consent.createConsentPolicy(basePolicy('p-1') as any);
    expect(created.ok).toBe(true);

    const result = await verify(consent, 'p-1', ['read_conditions']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.allowed).toBe(true);
      expect(result.value.granted_scope).toContain('read_conditions');
    }
  });

  it('denies scopes that were not granted', async () => {
    const consent = engine();
    await consent.createConsentPolicy(basePolicy('p-1') as any);

    const result = await verify(consent, 'p-1', ['read_genetic']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.allowed).toBe(false);
      expect(result.value.denied_scope).toContain('read_genetic');
    }
  });

  it('denies when purpose does not match the policy', async () => {
    const consent = engine();
    await consent.createConsentPolicy(basePolicy('p-1') as any);

    const result = await verify(consent, 'p-1', ['read_conditions'], 'research');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.allowed).toBe(false);
    }
  });

  it('denies patients without a policy', async () => {
    const consent = engine();
    const result = await verify(consent, 'p-nobody', ['read_conditions']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.allowed).toBe(false);
    }
  });

  it('revokes consent without deadlocking (regression: mutex re-entrancy hang)', async () => {
    const consent = engine();
    const created = await consent.createConsentPolicy(basePolicy('p-1') as any);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Before the fix this promise NEVER settled (non-reentrant mutex deadlock).
    // Jest's test timeout turns a regression here into a failure.
    const revoked = await consent.revokeConsent(created.value.id!, 'patient withdrew');
    expect(revoked.ok).toBe(true);
    if (revoked.ok) {
      expect(revoked.value.status).toBe('revoked');
    }

    const after = await verify(consent, 'p-1', ['read_conditions']);
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.value.allowed).toBe(false);
    }
  });

  it('treats expired policies as inactive', async () => {
    const consent = engine();
    const expired = {
      ...basePolicy('p-1'),
      expires: new Date(Date.now() - 1000).toISOString(),
    };
    const created = await consent.createConsentPolicy(expired as any);
    expect(created.ok).toBe(true);

    const result = await verify(consent, 'p-1', ['read_conditions']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.allowed).toBe(false);
    }
  });
});
