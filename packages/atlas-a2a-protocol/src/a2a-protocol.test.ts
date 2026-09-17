import { A2AProtocolManager } from './index';
import { createSHARPExtensionManager } from './sharp-extension';

const now = () => new Date().toISOString();

describe('atlas-a2a-protocol: A2A message bus', () => {
  const manager = () => new A2AProtocolManager();

  const capability = (agentId: string, agentType: 'TRIAGE' | 'COORDINATOR') => ({
    agentId,
    agentType,
    capabilities: ['symptom_analysis'],
    supportedMessageTypes: ['REQUEST', 'RESPONSE', 'HANDOFF'],
    status: 'ACTIVE' as const,
    lastHeartbeat: now(),
  });

  it('registers agents and discovers them by type', async () => {
    const a2a = manager();
    const r1 = await a2a.registerAgent(capability('triage-1', 'TRIAGE') as any);
    const r2 = await a2a.registerAgent(capability('coord-1', 'COORDINATOR') as any);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);

    const found = await a2a.discoverAgents({ agentType: 'TRIAGE' });
    expect(found.ok).toBe(true);
    if (found.ok) {
      expect(found.value.some((a: any) => a.agentId === 'triage-1')).toBe(true);
    }
  });

  it('delivers messages between registered agents', async () => {
    const a2a = manager();
    await a2a.registerAgent(capability('triage-1', 'TRIAGE') as any);
    await a2a.registerAgent(capability('coord-1', 'COORDINATOR') as any);

    const sent = await a2a.sendMessage({
      messageId: 'msg-1',
      timestamp: now(),
      fromAgent: 'coord-1',
      toAgent: 'triage-1',
      messageType: 'REQUEST',
      protocolVersion: '1.0',
      sessionId: 's-1',
      patientId: 'p-1',
      payload: { symptoms: ['chest pain'] },
      priority: 'URGENT',
      requiresResponse: true,
    } as any);
    expect(sent.ok).toBe(true);
  });

  it('runs the full handoff lifecycle PENDING -> ACCEPTED -> COMPLETED', async () => {
    const a2a = manager();
    await a2a.registerAgent(capability('triage-1', 'TRIAGE') as any);
    await a2a.registerAgent(capability('coord-1', 'COORDINATOR') as any);

    const initiated = await a2a.initiateHandoff({
      handoffId: 'h-1',
      fromAgent: 'triage-1',
      toAgent: 'coord-1',
      handoffType: 'ESCALATION',
      patientId: 'p-1',
      sessionId: 's-1',
      context: { urgency: 'EMERGENT' },
      urgency: 'EMERGENT',
      timeline: { requested: now() },
      status: 'PENDING',
    } as any);
    expect(initiated.ok).toBe(true);
    if (initiated.ok) expect(initiated.value.status).toBe('PENDING');

    const accepted = await a2a.acceptHandoff('h-1', 'coord-1');
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.value.status).toBe('ACCEPTED');

    const completed = await a2a.completeHandoff('h-1', { note: 'routed to ED' }, 'coord-1');
    expect(completed.ok).toBe(true);
    if (completed.ok) expect(completed.value.status).toBe('COMPLETED');
  });
});

describe('atlas-a2a-protocol: SHARP extension (HMAC-SHA256 propagation tokens)', () => {
  const sharp = () => createSHARPExtensionManager({ secretKey: 'test-secret-key' } as any);

  it('creates a context with a cryptographic propagation token that validates', async () => {
    const mgr: any = sharp();
    const created = await mgr.createContext('p-1', 's-1', 'fhir-token', 'consent-token');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.propagationToken).toMatch(/^[a-f0-9]{64}$/);

    const valid = await mgr.validateContext(created.value);
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(valid.value).toBe(true);
  });

  it('rejects a tampered context', async () => {
    const mgr: any = sharp();
    const created = await mgr.createContext('p-1', 's-1');
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const tampered = { ...created.value, patientId: 'p-EVIL' };
    const valid = await mgr.validateContext(tampered);
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(valid.value).toBe(false);
  });

  it('propagates context to another agent with a re-signed token', async () => {
    const mgr: any = sharp();
    const created = await mgr.createContext('p-1', 's-1');
    expect(created.ok).toBe(true);

    const propagated = await mgr.propagateContext('s-1', 'coord-1');
    expect(propagated.ok).toBe(true);
    if (propagated.ok) {
      expect(propagated.value.metadata.propagatedTo).toBe('coord-1');
      const valid = await mgr.validateContext(propagated.value);
      expect(valid.ok && valid.value).toBe(true);
    }
  });

  it('rejects propagation for unknown sessions', async () => {
    const mgr: any = sharp();
    const propagated = await mgr.propagateContext('does-not-exist', 'coord-1');
    expect(propagated.ok).toBe(false);
  });
});
