import { createServer, type Server } from 'node:http';
import { AtlasFhirClient } from './client';

/**
 * Regression suite for FHIR URL path injection: resource ids / types are
 * attacker-controllable in most integrations and were previously spliced
 * into request URLs unencoded (`Patient/../../metadata` escaped the
 * configured base URL). A local recording server proves no request is made
 * for invalid segments and that legitimate ids still resolve.
 */
describe('atlas-std-fhir client path-injection regressions', () => {
  let server: Server;
  let baseUrl: string;
  const requestedUrls: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      requestedUrls.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'application/fhir+json' });
      res.end(JSON.stringify({ resourceType: 'Patient', id: 'nhanes-1', active: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    baseUrl = `http://127.0.0.1:${address.port}/baseR4`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    requestedUrls.length = 0;
  });

  const client = () => new AtlasFhirClient({ baseUrl });

  it('reads a legitimate FHIR id', async () => {
    const result = await client().read('Patient', 'nhanes-111523');
    expect(result.id).toBe('nhanes-1');
    expect(requestedUrls).toEqual(['/baseR4/Patient/nhanes-111523']);
  });

  it.each([
    ['Patient', '../../metadata?limit=1'],
    ['Patient', '..'],
    ['Patient', 'a%2f..%2fsecret'],
    ['Patient', 'has/slash'],
    ['Patient', ''],
    ['../admin', '123'],
    ['Patient/extra', '123'],
    ['patient', '123'],
  ])('rejects read(%s, %s) without issuing a request', async (resourceType, id) => {
    await expect(client().read(resourceType, id)).rejects.toThrow(/Invalid FHIR/);
    expect(requestedUrls).toEqual([]);
  });

  it('rejects traversal in delete() and create()', async () => {
    await expect(client().delete('Patient', '../metadata')).rejects.toThrow(/Invalid FHIR/);
    await expect(client().create({ resourceType: '../evil' })).rejects.toThrow(/Invalid FHIR/);
    expect(requestedUrls).toEqual([]);
  });

  it('keeps search parameters URL-encoded', async () => {
    await client().search('Patient', { _id: 'a&injected=1', _count: 1 });
    expect(requestedUrls).toHaveLength(1);
    expect(requestedUrls[0]).toContain('_id=a%26injected%3D1');
  });
});
