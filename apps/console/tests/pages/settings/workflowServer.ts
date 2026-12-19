import { http, HttpResponse } from 'msw';
import { defaultCategorySettings } from '@shared/categories';
import { DEFAULT_CHANNEL_SETTINGS, type ChannelSettings } from '@shared/channels';
import { DEFAULT_PRIORITY_SETTINGS, type PrioritySettings } from '@shared/priorities';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  type WorkflowLayout,
  type WorkflowSettings,
} from '@shared/workflow';
import { server } from '../../mocks/server';

/**
 * Serves the workflow bundle, records every layout PUT body in `layoutPuts`, counts bundle
 * reads in `counts`, and reports zero usage for every status.
 */
export function mockWorkflowServer(workflow: WorkflowSettings = DEFAULT_WORKFLOW_SETTINGS) {
  let layout: WorkflowLayout = { statusPositions: {} };
  const layoutPuts: Partial<WorkflowLayout>[] = [];
  const counts = { bundleGets: 0 };
  const savedIds = new Set(workflow.statuses.map((status) => status.id));

  server.use(
    http.get('/api/v2/settings/workflow', () => {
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
    http.get('/api/v2/settings/workflow/usage', () =>
      HttpResponse.json({
        success: true,
        usage: { statuses: {} },
      })
    ),
    http.put('/api/v2/settings/workflow/layout', async ({ request }) => {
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

export function mockPrioritiesServer(priorities: PrioritySettings = DEFAULT_PRIORITY_SETTINGS) {
  server.use(
    http.get('/api/v2/settings/priorities', () =>
      HttpResponse.json({
        success: true,
        priorities,
        projectPriorities: {},
      })
    ),
    http.get('/api/v2/settings/priorities/usage', () =>
      HttpResponse.json({
        success: true,
        usage: { priorities: {} },
      })
    )
  );
}

export function mockChannelsServer(channels: ChannelSettings = DEFAULT_CHANNEL_SETTINGS) {
  server.use(
    http.get('/api/v2/settings/categories', () =>
      HttpResponse.json({ categories: defaultCategorySettings(), lockedIds: [], isCustom: false })
    ),
    http.get('/api/v2/settings/channels', () =>
      HttpResponse.json({
        success: true,
        channels,
        projectChannels: {},
      })
    ),
    http.get('/api/v2/settings/channels/usage', () =>
      HttpResponse.json({
        success: true,
        usage: { channels: {} },
      })
    )
  );
}
