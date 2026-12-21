import { ConsentCheckSchema, ConsentManager } from './server';

/**
 * Regression: scope matching was substring-based in both directions, so an
 * empty action and vague actions like "read" were authorized by a
 * "read_conditions" grant. Matching is now exact.
 */
describe('atlas-mcp-consent scope enforcement', () => {
  const grant = async (manager: ConsentManager, patientId: string, scope: string[]) =>
    manager.requestConsent({
      patientId,
      consentType: 'TREATMENT',
      scope,
      providerId: 'dr-1',
      purpose: 'treatment',
    } as any);

  it('allows only exact granted actions', async () => {
    const manager = new ConsentManager();
    await grant(manager, 'p-1', ['read_conditions']);

    const exact = await manager.checkConsent({ patientId: 'p-1', consentType: 'TREATMENT', action: 'read_conditions' });
    expect(exact.allowed).toBe(true);

    const substring = await manager.checkConsent({ patientId: 'p-1', consentType: 'TREATMENT', action: 'read' });
    expect(substring.allowed).toBe(false);

    const empty = await manager.checkConsent({ patientId: 'p-1', consentType: 'TREATMENT', action: '' });
    expect(empty.allowed).toBe(false);

    const unrelated = await manager.checkConsent({ patientId: 'p-1', consentType: 'TREATMENT', action: 'delete_record' });
    expect(unrelated.allowed).toBe(false);
  });

  it('rejects empty actions at the schema boundary', () => {
    expect(() =>
      ConsentCheckSchema.parse({ patientId: 'p-1', consentType: 'TREATMENT', action: '' }),
    ).toThrow();
  });

  it('denies after revocation and honors any still-valid grant', async () => {
    const manager = new ConsentManager();
    const first = await grant(manager, 'p-1', ['read_conditions']);
    await grant(manager, 'p-1', ['read_medications']);

    // Older grant still valid even though a newer consent exists.
    const viaOlder = await manager.checkConsent({ patientId: 'p-1', consentType: 'TREATMENT', action: 'read_conditions' });
    expect(viaOlder.allowed).toBe(true);

    await manager.revokeConsent(first.id);
    const afterRevoke = await manager.checkConsent({ patientId: 'p-1', consentType: 'TREATMENT', action: 'read_conditions' });
    expect(afterRevoke.allowed).toBe(false);
  });
});
