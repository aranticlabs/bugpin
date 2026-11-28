import { http, HttpResponse } from 'msw';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  type WorkflowLayout,
  type WorkflowSettings,
} from '@shared/workflow';
import { server } from '../../mocks/server';

/**
 * Serves the workflow bundle, records every layout PUT body in `layoutPuts`, counts bundle
 * reads in `counts`, and reports zero
 * usage for every status, priority, and channel.
 */
export function mockWorkflowServer(workflow: WorkflowSettings = DEFAULT_WORKFLOW_SETTINGS) {
  let layout: WorkflowLayout = { statusPositions: {} };
  const layoutPuts: Partial<WorkflowLayout>[] = [];
  const counts = { bundleGets: 0 };
  const savedIds = new Set(workflow.statuses.map((status) => status.id));

  server.use(
    http.get('/api/settings/workflow', () => {
      counts.bundleGets += 1;
      // Like the real server, reads only return positions of statuses in the saved workflow.
      const savedLayout: WorkflowLayout = {
        ...layout,
        statusPositions: Object.fromEntries(
          Object.entries(layout.statusPositions).filter(([id]) => savedIds.has(id))
        ),
      };
      return HttpResponse.json({
        success: true,
        workflow,
        layout: savedLayout,
        projectWorkflows: {},
      });
    }),
    http.get('/api/settings/workflow/usage', () =>
      HttpResponse.json({
        success: true,
        usage: { statuses: {}, priorities: {}, channels: {} },
      })
    ),
    http.put('/api/settings/workflow/layout', async ({ request }) => {
      const body = (await request.json()) as Partial<WorkflowLayout>;
      layoutPuts.push(body);
      const startPosition = body.startPosition ?? layout.startPosition;
      layout = {
        ...(startPosition ? { startPosition } : {}),
        statusPositions: { ...layout.statusPositions, ...body.statusPositions },
      };
      return HttpResponse.json({ success: true, layout });
    })
  );

  return { layoutPuts, counts };
}
