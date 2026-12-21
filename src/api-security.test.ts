/* eslint-disable @typescript-eslint/no-explicit-any -- security tests deliberately cast past public types to probe internals */
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { createApp } from './demo/api-demo';

/**
 * HTTP-layer security regressions for the ATLAS API (src/demo/api-demo.ts):
 * X-Forwarded-For rate-limit bypass, x-request-id reflection, body-parser
 * error mapping, consent enforcement, patientRef reversibility, and
 * life-threat triage coverage in the API engine.
 */

async function startTestServer(config: Record<string, unknown>) {
  const app = createApp({ config } as any);
  const server: Server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server has no address');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const close = async () => {
    (app.locals.rateLimiter as { dispose?: () => void } | undefined)?.dispose?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { baseUrl, close };
}

const postJson = (baseUrl: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('ATLAS API security regressions', () => {
  it('rate limiting cannot be bypassed by rotating X-Forwarded-For (regression: spoofable client key)', async () => {
    const { baseUrl, close } = await startTestServer({
      rateLimit: { windowMs: 60_000, maxRequests: 3, cleanupIntervalMs: 300_000 },
    });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        const res = await postJson(baseUrl, '/triage/preview', { symptoms: ['cough'] }, {
          'x-forwarded-for': `10.0.0.${i}`,
        });
        statuses.push(res.status);
        await res.arrayBuffer();
      }
      expect(statuses).toEqual([200, 200, 200, 429, 429]);
    } finally {
      await close();
    }
  });

  it('does not reflect oversized/malformed x-request-id values', async () => {
    const { baseUrl, close } = await startTestServer({});
    try {
      const res = await fetch(`${baseUrl}/health`, {
        headers: { 'x-request-id': 'a'.repeat(5000) },
      });
      expect(res.status).toBe(200);
      const echoed = res.headers.get('x-request-id') ?? '';
      expect(echoed.length).toBeLessThanOrEqual(128);
      expect(echoed).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await close();
    }
  });

  it('maps malformed JSON to 400 and oversized bodies to 413 (regression: both were 500)', async () => {
    const { baseUrl, close } = await startTestServer({ jsonBodyLimit: '1kb' });
    try {
      const malformed = await postJson(baseUrl, '/triage/preview', '{not json');
      expect(malformed.status).toBe(400);
      expect(((await malformed.json()) as any).code).toBe('VALIDATION_ERROR');

      const oversized = await postJson(baseUrl, '/triage/preview', { symptoms: ['x'.repeat(5000)] });
      expect(oversized.status).toBe(413);
      expect(((await oversized.json()) as any).code).toBe('PAYLOAD_TOO_LARGE');
    } finally {
      await close();
    }
  });

  it('enforces explicit consent when configured', async () => {
    const { baseUrl, close } = await startTestServer({ requireExplicitConsent: true });
    try {
      const denied = await postJson(baseUrl, '/triage', {
        patientId: 'maria-1',
        symptoms: ['cough'],
      });
      expect(denied.status).toBe(403);
      expect(((await denied.json()) as any).code).toBe('CONSENT_REQUIRED');

      const allowed = await postJson(baseUrl, '/triage', {
        patientId: 'maria-1',
        symptoms: ['cough'],
        consent: { provided: true, scope: 'TRIAGE' },
      });
      expect(allowed.status).toBe(200);
    } finally {
      await close();
    }
  });

  it('writes a valid audit chain and does not expose reversible patient refs', async () => {
    const { baseUrl, close } = await startTestServer({});
    try {
      const triage = await postJson(baseUrl, '/triage', {
        patientId: 'maria-1',
        symptoms: ['crushing chest pain radiating to left arm', 'sweating'],
      });
      expect(triage.status).toBe(200);

      const validate = await fetch(`${baseUrl}/audit/validate`);
      const validation = (await validate.json()) as any;
      expect(validation.valid).toBe(true);
      expect(validation.totalEvents).toBeGreaterThanOrEqual(5);

      const auditRes = await fetch(`${baseUrl}/audit?limit=20`);
      const audit = (await auditRes.json()) as any;
      const refs = audit.events.map((e: any) => e.patientRef).filter(Boolean);
      expect(refs.length).toBeGreaterThan(0);
      const plainSha = createHash('sha256').update('maria-1').digest('hex');
      for (const ref of refs) {
        expect(ref).not.toBe(plainSha);
      }
      // Stable within the process so events for one patient correlate.
      expect(new Set(refs).size).toBe(1);
    } finally {
      await close();
    }
  });

  it.each(['seizure', 'unconscious', 'suicidal thoughts', 'stroke', 'vomiting blood', 'overdose', 'severe bleeding'])(
    'routes life-threat "%s" to EMERGENT/ED',
    async (symptom) => {
      const { baseUrl, close } = await startTestServer({});
      try {
        const res = await postJson(baseUrl, '/triage/preview', {
          symptoms: [symptom],
          patientContext: { age: 40 },
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as any;
        expect(body.triage.urgency).toBe('EMERGENT');
        expect(body.triage.pathway).toBe('ED');
      } finally {
        await close();
      }
    },
  );

  it('does not escalate a negated chest-pain mention to EMERGENT', async () => {
    const { baseUrl, close } = await startTestServer({});
    try {
      const res = await postJson(baseUrl, '/triage/preview', {
        symptoms: ['no chest pain', 'mild cough'],
        patientContext: { age: 40 },
      });
      const body = (await res.json()) as any;
      expect(body.triage.urgency).not.toBe('EMERGENT');
    } finally {
      await close();
    }
  });

  it('REGRESSION: abnormal vitals escalate a mild presentation (vitals floor)', async () => {
    const { baseUrl, close } = await startTestServer({});
    try {
      const hr = await postJson(baseUrl, '/triage/preview', {
        symptoms: ['mild cough'],
        patientContext: { age: 50, vitals: { hr: 145 } },
      });
      expect(((await hr.json()) as any).triage.urgency).toBe('URGENT');

      const bp = await postJson(baseUrl, '/triage/preview', {
        symptoms: ['mild cough'],
        patientContext: { age: 50, vitals: { bp: '185/120' } },
      });
      expect(((await bp.json()) as any).triage.urgency).toBe('URGENT');

      const spo2 = await postJson(baseUrl, '/triage/preview', {
        symptoms: ['mild cough'],
        patientContext: { age: 50, vitals: { oxygenSaturation: 88 } },
      });
      expect(((await spo2.json()) as any).triage.urgency).toBe('EMERGENT');

      const control = await postJson(baseUrl, '/triage/preview', {
        symptoms: ['mild cough'],
        patientContext: { age: 50, vitals: { hr: 72, bp: '118/76' } },
      });
      expect(((await control.json()) as any).triage.urgency).toBe('ROUTINE');
    } finally {
      await close();
    }
  });
});
