import { expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/server';
import { renderWithQuery, screen, userEvent } from '../utils';
import { useFeedbackCount, useFeedbackReview } from '../../src/hooks/useFeedbackReview';

function Review() {
  const count = useFeedbackCount('project');
  const review = useFeedbackReview();
  return (
    <button onClick={() => review.mutate({ ids: ['a', 'b'], reviewed: true })}>
      Review {count.data}
    </button>
  );
}

it('refreshes the scoped outstanding count after a bulk review', async () => {
  let count = 2;
  server.use(
    http.get('/api/v2/reports/feedback/count', ({ request }) => {
      expect(new URL(request.url).searchParams.get('projectId')).toBe('project');
      return HttpResponse.json({ success: true, count });
    }),
    http.post('/api/v2/reports/feedback/review', async ({ request }) => {
      expect(await request.json()).toEqual({ ids: ['a', 'b'], reviewed: true });
      count = 0;
      return HttpResponse.json({ success: true, changed: 2 });
    })
  );
  renderWithQuery(<Review />);
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Review 2' }));
  expect(await screen.findByRole('button', { name: 'Review 0' })).toBeVisible();
});
