import { createAuditLogger } from './index';

describe('atlas-tool-audit: SHA-256 hash chain', () => {
  const logger = () => createAuditLogger({ systemId: 'test', environment: 'test' });

  const logOne = async (audit: ReturnType<typeof createAuditLogger>, action: string) =>
    audit.logEvent({
      type: 'ACCESS',
      action,
      actor: { id: 'agent-1', type: 'agent', name: 'Agent 1' },
      resource: { type: 'Patient', id: 'p-1' },
      patient_id: 'p-1',
      purpose: 'treatment',
      result: 'success',
    });

  it('logs events with sha256 hashes linked into a chain', async () => {
    const audit = logger();
    const r1 = await logOne(audit, 'READ');
    const r2 = await logOne(audit, 'UPDATE');

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;

    expect(r1.value.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(r2.value.previous_hash).toBe(r1.value.hash);
  });

  it('validates a pristine chain as VALID (regression: false TAMPERED)', async () => {
    const audit = logger();
    await logOne(audit, 'READ');
    await logOne(audit, 'UPDATE');
    await logOne(audit, 'CREATE');

    const validation = await audit.validateChain();
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.valid).toBe(true);
    expect(validation.value.chain_integrity).toBe('VALID');
    expect(validation.value.total_events).toBe(3);
    expect(validation.value.tampered_events).toEqual([]);
  });

  it('detects tampering with a stored event', async () => {
    const audit = logger();
    await logOne(audit, 'READ');
    await logOne(audit, 'UPDATE');

    // Mutate a stored event behind the logger's back, simulating a
    // storage-level edit (e.g. direct DB tampering). getAllEvents() now
    // returns deep copies, so this reaches into the internal store array
    // the way an attacker with storage access would.
    const internalEvents = (audit as any).store.events;
    internalEvents[0].action = 'DELETE';

    const validation = await audit.validateChain();
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.valid).toBe(false);
    expect(validation.value.tampered).toBe(true);
    expect(validation.value.tampered_events).toHaveLength(1);
  });

  it("rejects result values outside the enum (regression: silent 'SUCCESS' loss)", async () => {
    const audit = logger();
    const bad = await audit.logEvent({
      type: 'ACCESS',
      action: 'READ',
      actor: { id: 'agent-1', type: 'agent' },
      resource: { type: 'Patient', id: 'p-1' },
      patient_id: 'p-1',
      result: 'SUCCESS' as any, // uppercase must be rejected, not silently dropped
    });

    expect(bad.ok).toBe(false);

    const stats = await audit.getStatistics();
    expect(stats.ok).toBe(true);
    if (stats.ok) {
      expect(stats.value.total_events).toBe(0);
    }
  });

  it('queries events by patient', async () => {
    const audit = logger();
    await logOne(audit, 'READ');

    const queried = await audit.queryEvents({ patient_id: 'p-1', sort_by: 'timestamp', sort_order: 'desc' } as any);
    expect(queried.ok).toBe(true);
    if (queried.ok) {
      expect(queried.value).toHaveLength(1);
      expect(queried.value[0].patient_id).toBe('p-1');
    }
  });
});
