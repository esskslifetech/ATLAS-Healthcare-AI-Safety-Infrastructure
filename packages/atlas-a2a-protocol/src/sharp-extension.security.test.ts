import { A2AProtocolManager } from './index';
import { createSHARPExtensionManager } from './sharp-extension';

describe('atlas-a2a-protocol SHARP security regressions', () => {
  const sharp = () => createSHARPExtensionManager({ secretKey: 'test-secret-key' } as any);

  it('rejects a consent token presented as a FHIR token (regression: type confusion returned valid=true)', () => {
    const mgr: any = sharp();
    const consent = mgr.generateConsentToken('p-1', ['read_conditions']);
    const fhir = mgr.generateFHIRToken('p-1', ['patient/read']);
    expect(consent.ok && fhir.ok).toBe(true);

    const asFhir = mgr.validateFHIRToken(consent.value);
    expect(asFhir.ok).toBe(true);
    expect(asFhir.value.valid).toBe(false);

    const asConsent = mgr.validateConsentToken(fhir.value, 'patient/read');
    expect(asConsent.ok).toBe(true);
    expect(asConsent.value.valid).toBe(false);

    // Correctly-typed tokens still validate.
    expect(mgr.validateFHIRToken(fhir.value).value.valid).toBe(true);
    expect(mgr.validateConsentToken(consent.value, 'read_conditions').value.valid).toBe(true);
  });

  it('rejects tampered signatures, alg confusion, and malformed tokens', () => {
    const mgr: any = sharp();
    const fhir = mgr.generateFHIRToken('p-1', ['patient/read']);
    const [header, payload] = fhir.value.split('.');

    const tamperedSig = `${header}.${payload}.${'A'.repeat(43)}`;
    expect(mgr.validateFHIRToken(tamperedSig).ok).toBe(false);

    const flippedPayload = `${header}.${payload[0] === 'A' ? 'B' : 'A'}${payload.slice(1)}.${fhir.value.split('.')[2]}`;
    expect(mgr.validateFHIRToken(flippedPayload).ok).toBe(false);

    const noneAlgHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    expect(mgr.validateFHIRToken(`${noneAlgHeader}.${payload}.`).ok).toBe(false);

    expect(mgr.validateFHIRToken('only.two').ok).toBe(false);
    expect(mgr.validateFHIRToken('a.b.c.d').ok).toBe(false);
    expect(mgr.validateFHIRToken('').ok).toBe(false);
  });

  it('rejects tokens signed with a different secret and expired tokens', () => {
    const mgr: any = sharp();
    const other: any = createSHARPExtensionManager({ secretKey: 'other-secret' } as any);
    const fhir = mgr.generateFHIRToken('p-1', ['patient/read']);
    expect(other.validateFHIRToken(fhir.value).ok).toBe(false);

    const expiredMgr: any = createSHARPExtensionManager({
      secretKey: 'test-secret-key',
      fhirTokenTTLMs: -1000,
    } as any);
    const expired = expiredMgr.generateFHIRToken('p-1', ['patient/read']);
    const validated = expiredMgr.validateFHIRToken(expired.value);
    expect(validated.ok).toBe(true);
    expect(validated.value.valid).toBe(false);
  });

  it('honors SHARP_SESSION_SECRET so separate managers share validation', () => {
    const previous = process.env.SHARP_SESSION_SECRET;
    process.env.SHARP_SESSION_SECRET = 'env-provided-secret';
    try {
      const a: any = createSHARPExtensionManager();
      const b: any = createSHARPExtensionManager({ secretKey: 'env-provided-secret' } as any);
      const token = a.generateFHIRToken('p-1', ['patient/read']);
      expect(token.ok).toBe(true);
      expect(b.validateFHIRToken(token.value).value.valid).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.SHARP_SESSION_SECRET;
      else process.env.SHARP_SESSION_SECRET = previous;
    }
  });

  it('fails closed in production when no secret is configured', () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousSecret = process.env.SHARP_SESSION_SECRET;
    process.env.NODE_ENV = 'production';
    delete process.env.SHARP_SESSION_SECRET;
    try {
      expect(() => createSHARPExtensionManager()).toThrow(/SHARP_SESSION_SECRET/);
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
      if (previousSecret === undefined) delete process.env.SHARP_SESSION_SECRET;
      else process.env.SHARP_SESSION_SECRET = previousSecret;
    }
  });
});

describe('atlas-a2a-protocol handoff authorization', () => {
  const now = () => new Date().toISOString();
  const capability = (agentId: string, agentType: 'TRIAGE' | 'COORDINATOR') => ({
    agentId,
    agentType,
    capabilities: ['symptom_analysis'],
    supportedMessageTypes: ['REQUEST', 'RESPONSE', 'HANDOFF'],
    status: 'ACTIVE' as const,
    lastHeartbeat: now(),
  });

  it('only the receiving agent may fail a handoff (regression: any caller could kill any handoff)', async () => {
    const a2a = new A2AProtocolManager();
    await a2a.registerAgent(capability('triage-1', 'TRIAGE') as any);
    await a2a.registerAgent(capability('coord-1', 'COORDINATOR') as any);
    await a2a.registerAgent(capability('evil-1', 'COORDINATOR') as any);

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

    const forbidden = await a2a.failHandoff('h-1', 'sabotage', 'evil-1');
    expect(forbidden.ok).toBe(false);

    const allowed = await a2a.failHandoff('h-1', 'receiver unavailable', 'coord-1');
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.value.status).toBe('FAILED');
  });
});
