import { createAuditLogger } from './index';

type Audit = ReturnType<typeof createAuditLogger>;

const logOne = (audit: Audit, i: number) =>
  audit.logEvent({
    type: 'ACCESS',
    action: 'READ',
    actor: { id: 'agent-1', type: 'agent', name: 'Agent 1', role: 'reader' } as any,
    resource: { type: 'Patient', id: `p-${i}` },
    patient_id: `p-${i}`,
    purpose: 'treatment',
    result: 'success',
    details: `detail-${i}`,
    metadata: { ip_address: '10.0.0.1', custom: 'original' },
  });

describe('atlas-tool-audit security regressions', () => {
  it('keeps a single linear chain under concurrent logging (regression: chain forked, 29/30 events invalid)', async () => {
    const audit = createAuditLogger({ systemId: 'test', environment: 'test' });

    await Promise.all(Array.from({ length: 50 }, (_, i) => logOne(audit, i)));

    const validation = await audit.validateChain();
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.valid).toBe(true);
    expect(validation.value.total_events).toBe(50);
  });

  it('detects tampering with nested fields (regression: metadata/actor.name were outside the hash)', async () => {
    const audit = createAuditLogger({ systemId: 'test', environment: 'test' });
    await logOne(audit, 1);
    await logOne(audit, 2);

    // Storage-level tamper touching ONLY nested fields that the old
    // array-replacer hash silently excluded from the digest.
    const internal = (audit as any).store.events;
    internal[0].metadata.ip_address = '6.6.6.6';
    internal[0].metadata.custom = 'tampered';
    internal[0].actor.name = 'Dr Evil';
    internal[0].actor.role = 'admin';

    const validation = await audit.validateChain();
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.valid).toBe(false);
    expect(validation.value.tampered).toBe(true);
  });

  it('isolates stored events from caller-held references (regression: mutation rewrote history)', async () => {
    const audit = createAuditLogger({ systemId: 'test', environment: 'test' });
    const logged = await logOne(audit, 1);
    expect(logged.ok).toBe(true);
    if (!logged.ok) return;

    // Mutate every reference the caller can obtain.
    (logged.value as any).metadata.custom = 'tampered';
    (logged.value as any).actor.id = 'attacker';
    const queried = await audit.queryEvents({ patient_id: 'p-1' } as any);
    expect(queried.ok).toBe(true);
    if (queried.ok) {
      (queried.value[0] as any).details = 'tampered';
      (queried.value[0] as any).metadata.ip_address = '6.6.6.6';
    }

    const validation = await audit.validateChain();
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.valid).toBe(true);
  });
});
