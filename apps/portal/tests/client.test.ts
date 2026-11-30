import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { portalApiUrl, portalFetch } from '../src/api/client';
import { server } from './setup';

it('sends portal requests to the versioned portal API', async () => {
  const requested: string[] = [];
  server.use(
    http.get('/api/v2/portal/me', ({ request }) => {
      requested.push(new URL(request.url).pathname);
      return HttpResponse.json({ success: true });
    })
  );

  await portalFetch('/me');

  expect(requested).toEqual(['/api/v2/portal/me']);
});

it('builds versioned portal API URLs for requests outside portalFetch', () => {
  expect(portalApiUrl('/events')).toBe('/api/v2/portal/events');
});
