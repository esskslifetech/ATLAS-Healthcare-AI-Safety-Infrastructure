import { createTriageAgent } from './index';

const baseRequest = (over: Record<string, unknown> = {}) => ({
  patient_id: 'p-1',
  symptoms: [
    {
      description: 'chest pain',
      duration: '2 hours',
      severity: 'severe',
      onset: 'gradual',
      location: 'chest',
      associated_symptoms: ['sweating', 'nausea'],
    },
  ],
  vital_signs: {
    blood_pressure_systolic: 145,
    blood_pressure_diastolic: 95,
    heart_rate: 110,
    temperature: 37.2,
    oxygen_saturation: 96,
    pain_scale: 8,
  },
  medical_history: ['Hypertension', 'Type 2 Diabetes'],
  medications: ['Lisinopril', 'Metformin', 'Warfarin'],
  allergies: ['Penicillin', 'Sulfa drugs'],
  context: { reported_by: 'patient', timestamp: new Date().toISOString(), location: 'home' },
  ...over,
});

describe('atlas-agent-triage: rule-based clinical engine', () => {
  const agent = createTriageAgent();

  it('classifies chest pain as EMERGENT and routes to ED (regression: demo stub said ROUTINE)', async () => {
    const result = await agent.assessTriage(baseRequest() as any);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.urgency).toBe('EMERGENT');
    expect(result.value.suggested_pathway).toBe('ED');
    expect(result.value.requires_immediate_attention).toBe(true);
    expect(result.value.red_flags.length).toBeGreaterThan(0);
  });

  it('produces ICD-10 mapped differential diagnoses', async () => {
    const result = await agent.assessTriage(baseRequest() as any);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const conditions = result.value.differential.map((d: any) => d.condition);
    expect(conditions).toContain('Acute Myocardial Infarction');
    const ami = result.value.differential.find((d: any) => d.condition === 'Acute Myocardial Infarction');
    expect((ami as any).icd10).toBe('I21.9');
  });

  it('flags contraindications from patient allergies', async () => {
    const result = await agent.assessTriage(baseRequest() as any);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const joined = (result.value.contraindications ?? []).join(' ').toLowerCase();
    expect(joined).toContain('penicillin');
  });

  it('classifies a mild headache as ROUTINE / PRIMARY_CARE', async () => {
    const result = await agent.assessTriage(
      baseRequest({
        symptoms: [{ description: 'mild headache', severity: 'mild', onset: 'gradual' }],
        vital_signs: {
          blood_pressure_systolic: 118,
          blood_pressure_diastolic: 76,
          heart_rate: 72,
          temperature: 36.8,
          oxygen_saturation: 99,
          pain_scale: 2,
        },
      }) as any,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.urgency).toBe('ROUTINE');
    expect(result.value.suggested_pathway).toBe('PRIMARY_CARE');
    expect(result.value.requires_immediate_attention).toBe(false);
  });

  it('escalates on dangerous vital signs (SpO2 < 90)', async () => {
    const result = await agent.assessTriage(
      baseRequest({
        symptoms: [{ description: 'persistent cough', severity: 'moderate', onset: 'gradual' }],
        vital_signs: { oxygen_saturation: 84, heart_rate: 100, pain_scale: 3 },
      }) as any,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.urgency).toBe('EMERGENT');
  });

  it('rejects malformed requests via schema validation', async () => {
    const result = await agent.assessTriage({ patient_id: 'p-1' } as any);
    expect(result.ok).toBe(false);
  });
});
