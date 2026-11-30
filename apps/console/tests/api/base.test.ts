import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { api } from '../../src/api/client';
import { API_BASE, apiUrl } from '../../src/api/base';
import { licenseApi } from '../../src/api/license';
import { server } from '../mocks/server';

describe('API base', () => {
  it('sends client requests to the versioned API', async () => {
    const requested: string[] = [];
    server.use(
      http.get('/api/v2/base-probe', ({ request }) => {
        requested.push(new URL(request.url).pathname);
        return HttpResponse.json({ success: true });
      })
    );

    await api.get('/base-probe');

    expect(api.defaults.baseURL).toBe('/api/v2');
    expect(requested).toEqual(['/api/v2/base-probe']);
  });

  it('sends license requests to the versioned API', async () => {
    const requested: string[] = [];
    server.use(
      http.get('/api/v2/license/status', ({ request }) => {
        requested.push(new URL(request.url).pathname);
        return HttpResponse.json({ eeAvailable: false, licensed: false });
      })
    );

    await licenseApi.getStatus();

    expect(requested).toEqual(['/api/v2/license/status']);
  });

  it('builds versioned URLs for requests outside the client', () => {
    expect(API_BASE).toBe('/api/v2');
    expect(apiUrl('/events')).toBe('/api/v2/events');
    expect(apiUrl('storage/migration/stream')).toBe('/api/v2/storage/migration/stream');
  });
});
