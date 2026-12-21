import { createTriageAgent } from './index';

/**
 * Patient-safety regressions: life-threat phrasings must classify EMERGENT
 * even with mild/gradual qualifiers (previously 'unconscious', 'stroke',
 * 'suicidal' with moderate severity fell through to ROUTINE), and explicit
 * negations must not manufacture emergencies.
 */
describe('atlas-agent-triage safety regressions', () => {
  const agent = createTriageAgent();

  const assess = async (description: string, over: Record<string, unknown> = {}) => {
    const result = await agent.assessTriage({
      patient_id: 'p-1',
      symptoms: [{ description, severity: 'moderate', onset: 'gradual' }],
      context: { reported_by: 'patient', timestamp: new Date().toISOString() },
      ...over,
    } as any);
    expect(result.ok).toBe(true);
    if (!result.ok) throw result.error;
    return result.value;
  };

  it.each([
    'unconscious',
    'unresponsive',
    'stroke',
    'suicidal',
    'heart attack',
    'dyspnea',
    'vomiting blood',
    'overdose',
    'seizure',
    'anaphylaxis with throat swelling',
    'coughing blood',
    'sudden vision loss',
    'paralysis',
  ])('classifies "%s" as EMERGENT/ED without severity boosts', async (description) => {
    const result = await assess(description);
    expect(result.urgency).toBe('EMERGENT');
    expect(result.suggested_pathway).toBe('ED');
  });

  it('does not manufacture an emergency from a negated symptom', async () => {
    const result = await assess('no chest pain');
    expect(result.urgency).not.toBe('EMERGENT');
    expect(result.differential.some((d: any) => d.condition === 'Acute Myocardial Infarction')).toBe(false);
  });

  it('maps "heart attack" to an Acute Myocardial Infarction differential', async () => {
    const result = await assess('heart attack');
    expect(result.differential.map((d: any) => d.condition)).toContain('Acute Myocardial Infarction');
  });

  it('escalates SpO2 of 91% to at least URGENT', async () => {
    const result = await assess('persistent cough', {
      vital_signs: { oxygen_saturation: 91, heart_rate: 88, temperature: 37.0, pain_scale: 2 },
    });
    expect(['URGENT', 'EMERGENT']).toContain(result.urgency);
  });
});
