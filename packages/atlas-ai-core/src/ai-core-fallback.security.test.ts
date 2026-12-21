import { AITriageAgent, defaultAIConfig } from './index';

/**
 * The rule-based fallback is also the safety floor under LLM output, so its
 * emergency coverage and negation handling are security-critical.
 */
describe('atlas-ai-core fallback safety regressions', () => {
  const agent = new AITriageAgent({ ...defaultAIConfig, openaiApiKey: '' });

  const analyze = (symptoms: string[]) => agent.analyzeSymptoms({ symptoms } as any);

  it.each([
    'seizure',
    'unconscious',
    'suicidal thoughts',
    'overdose',
    'vomiting blood',
    'dyspnea',
    'heart attack',
    'anaphylaxis',
    'stroke symptoms',
  ])('classifies "%s" as EMERGENT', async (symptom) => {
    const result = await analyze([symptom]);
    expect(result.urgency).toBe('EMERGENT');
    expect(result.requiresImmediateAttention).toBe(true);
  });

  it('ignores explicitly negated emergency symptoms', async () => {
    const result = await analyze(['no chest pain']);
    expect(result.urgency).toBe('ROUTINE');
  });

  it('keeps routine presentations routine', async () => {
    const result = await analyze(['mild cough']);
    expect(result.urgency).toBe('ROUTINE');
  });

  it('REGRESSION: abnormal vitals escalate a mild presentation (vitals floor)', async () => {
    const withVitals = (vitals: Record<string, unknown>) =>
      agent.analyzeSymptoms({ symptoms: ['mild cough'], patientContext: { age: 50, vitals } } as any);

    expect((await withVitals({ heartRate: 145 })).urgency).toBe('URGENT');
    expect((await withVitals({ heartRate: 35 })).urgency).toBe('EMERGENT');
    expect((await withVitals({ bloodPressure: { systolic: 190, diastolic: 110 } })).urgency).toBe('URGENT');
    expect((await withVitals({ oxygenSaturation: 88 })).urgency).toBe('EMERGENT');
    expect((await withVitals({ heartRate: 72, bloodPressure: { systolic: 118, diastolic: 76 } })).urgency).toBe('ROUTINE');
  });
});
