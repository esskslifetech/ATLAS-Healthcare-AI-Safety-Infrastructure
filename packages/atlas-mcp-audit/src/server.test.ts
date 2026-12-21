import { AuditEventSchema, AuditManager, AuditQuerySchema } from './server';

describe('atlas-mcp-audit integrity regressions', () => {
  it('verifies its own chain, including nested details', async () => {
    const manager = new AuditManager();
    await manager.logEvent({
      eventId: 'e-1',
      timestamp: new Date().toISOString(),
      agentId: 'agent-1',
      patientId: 'p-1',
      action: 'READ',
      resource: 'Patient/p-1',
      details: { b: 1, a: { d: 4, c: 3 } },
    } as any);
    await manager.logEvent({
      eventId: 'e-2',
      timestamp: new Date().toISOString(),
      agentId: 'agent-1',
      patientId: 'p-1',
      action: 'READ',
    } as any);

    const verification = await manager.verifyAuditTrail();
    expect(verification.valid).toBe(true);
    expect(verification.issues).toEqual([]);
  });

  it('detects tampering inside nested details', async () => {
    const manager = new AuditManager();
    await manager.logEvent({
      eventId: 'e-1',
      timestamp: new Date().toISOString(),
      agentId: 'agent-1',
      patientId: 'p-1',
      action: 'READ',
      details: { note: 'original' },
    } as any);

    ((manager as any).events[0].details as any).note = 'tampered';

    const verification = await manager.verifyAuditTrail();
    expect(verification.valid).toBe(false);
    expect(verification.issues.length).toBeGreaterThan(0);
  });

  it('bounds query limits and validates timestamps', () => {
    expect(() => AuditQuerySchema.parse({ limit: -1 })).toThrow();
    expect(() => AuditQuerySchema.parse({ limit: 100000 })).toThrow();
    expect(() => AuditQuerySchema.parse({ limit: 5 }).limit).not.toThrow();
    expect(() =>
      AuditEventSchema.parse({
        eventId: 'e-1',
        timestamp: 'not-a-date',
        agentId: 'a',
        patientId: 'p',
        action: 'READ',
      }),
    ).toThrow();
  });
});
