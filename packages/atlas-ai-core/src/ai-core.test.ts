import { AITriageAgent } from './index';

describe('atlas-ai-core: rule-based fallback (no API key, no network)', () => {
  it('constructs without an API key (regression: constructor used to throw)', () => {
    expect(() => new AITriageAgent({ openaiApiKey: '' } as any)).not.toThrow();
  });

  it('falls back to rule-based triage and classifies chest pain as EMERGENT/ED', async () => {
    const agent = new AITriageAgent({ openaiApiKey: '' } as any);
    const result = await agent.analyzeSymptoms({
      symptoms: ['crushing chest pain radiating to left arm', 'sweating', 'nausea'],
      patientContext: { age: 41 },
    });

    expect(result.urgency).toBe('EMERGENT');
    expect(result.suggestedPathway).toBe('ED');
    expect(result.requiresImmediateAttention).toBe(true);
    expect(result.differential.length).toBeGreaterThan(0);
  });

  it('classifies routine symptoms as ROUTINE/TELEHEALTH in fallback mode', async () => {
    const agent = new AITriageAgent({ openaiApiKey: '' } as any);
    const result = await agent.analyzeSymptoms({
      symptoms: ['runny nose', 'sneezing'],
      patientContext: { age: 30 },
    });

    expect(result.urgency).toBe('ROUTINE');
    expect(result.suggestedPathway).toBe('TELEHEALTH');
    expect(result.requiresImmediateAttention).toBe(false);
  });
});
