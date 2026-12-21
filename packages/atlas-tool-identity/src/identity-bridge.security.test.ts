import { IdentityBridge, InMemoryTokenStore, normalizeIssuerUrl } from './identity-bridge';

describe('atlas-tool-identity security regressions', () => {
  it('generates RFC 7636-shaped PKCE verifiers with fresh entropy', () => {
    const a = IdentityBridge.generateCodeVerifier();
    const b = IdentityBridge.generateCodeVerifier();
    expect(a).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).not.toBe(b);
  });

  it('rejects malformed, non-http(s), and credential-bearing issuers', async () => {
    const bridge = new IdentityBridge();
    for (const issuer of ['not a url', 'ftp://evil.example', 'https://user:pass@evil.example', '', '   ']) {
      const result = await bridge.getSmartConfig(issuer);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect((result.error as any).code).toBe('INVALID_ISSUER');
      }
    }
  });

  it('normalizes issuers canonically', () => {
    expect(normalizeIssuerUrl('https://hapi.fhir.org/baseR4/')).toBe('https://hapi.fhir.org/baseR4');
    expect(normalizeIssuerUrl('https://hapi.fhir.org/baseR4')).toBe('https://hapi.fhir.org/baseR4');
    expect(normalizeIssuerUrl('file:///etc/passwd')).toBeNull();
  });

  it('isolates stored tokens from caller-held references (regression: expiry extension)', async () => {
    const store = new InMemoryTokenStore();
    const past = new Date(Date.now() - 1000).toISOString();
    const token = {
      id: 'tok-1',
      access_token: 'access',
      token_type: 'Bearer',
      expires_at: past,
      scope: 'patient/read',
      issuer: 'https://issuer.example',
      client_id: 'client-1',
      created_at: new Date().toISOString(),
    } as any;

    await store.storeToken(token);
    token.expires_at = '2999-01-01T00:00:00.000Z'; // mutate caller's copy

    const first = await store.getToken('tok-1');
    expect(first?.expires_at).toBe(past);

    first!.expires_at = '2999-01-01T00:00:00.000Z'; // mutate returned copy
    const second = await store.getToken('tok-1');
    expect(second?.expires_at).toBe(past);
    expect(await store.getActiveTokens('client-1')).toEqual([]);
  });
});
