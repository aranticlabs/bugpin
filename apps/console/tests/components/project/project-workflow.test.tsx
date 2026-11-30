import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { DEFAULT_WORKFLOW_SETTINGS, EMPTY_WORKFLOW_LAYOUT } from '@shared/workflow';
import type { WorkflowSettings } from '@shared/workflow';
import { server } from '../../mocks/server';
import { renderWithProviders, screen, userEvent, waitFor } from '../../utils';
import { ProjectWorkflow } from '../../../src/components/project/ProjectWorkflow';

function mockProjectWorkflow(initialCustom: boolean) {
  const calls = { puts: [] as WorkflowSettings[], deletes: 0 };
  let isCustom = initialCustom;
  let workflow: WorkflowSettings = DEFAULT_WORKFLOW_SETTINGS;
  server.use(
    http.get('/api/v2/projects/prj_1/workflow', () =>
      HttpResponse.json({
        success: true,
        workflow,
        layout: EMPTY_WORKFLOW_LAYOUT,
        isCustom,
        globalWorkflow: DEFAULT_WORKFLOW_SETTINGS,
        globalLayout: EMPTY_WORKFLOW_LAYOUT,
      })
    ),
    http.put('/api/v2/projects/prj_1/workflow', async ({ request }) => {
      workflow = (await request.json()) as WorkflowSettings;
      calls.puts.push(workflow);
      isCustom = true;
      return HttpResponse.json({
        success: true,
        workflow,
        layout: EMPTY_WORKFLOW_LAYOUT,
        isCustom,
      });
    }),
    http.delete('/api/v2/projects/prj_1/workflow', () => {
      calls.deletes += 1;
      isCustom = false;
      workflow = DEFAULT_WORKFLOW_SETTINGS;
      return HttpResponse.json({
        success: true,
        workflow,
        layout: EMPTY_WORKFLOW_LAYOUT,
        isCustom,
      });
    }),
    http.get('/api/v2/settings/workflow/usage', () =>
      HttpResponse.json({ success: true, usage: { statuses: {}, priorities: {}, channels: {} } })
    )
  );
  return calls;
}

describe('Project workflow tab', () => {
  it('shows the inherited global workflow read-only and copies it when Custom is turned on', async () => {
    const user = userEvent.setup();
    const calls = mockProjectWorkflow(false);
    renderWithProviders(<ProjectWorkflow projectId="prj_1" />);

    expect(await screen.findByText(/Inherits the global workflow/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reset to defaults/i })).not.toBeInTheDocument();
    const guide = screen.getByRole('link', { name: 'Workflow guide' });
    expect(guide).toHaveAttribute('href', 'https://docs.bugpin.io/configuration/workflow');
    expect(guide.closest('[inert]')).toBeNull();
    expect(screen.getByTestId('workflow-diagram-canvas')).toHaveAttribute('inert');

    await user.click(screen.getByRole('switch', { name: /custom workflow/i }));

    await waitFor(() => expect(calls.puts).toHaveLength(1));
    expect(calls.puts[0]?.statuses.map((status) => status.id)).toEqual(
      DEFAULT_WORKFLOW_SETTINGS.statuses.map((status) => status.id)
    );
    expect(await screen.findByRole('button', { name: /reset to defaults/i })).toBeInTheDocument();
    expect(screen.queryByText(/Inherits the global workflow/)).not.toBeInTheDocument();
  });

  it('asks for confirmation before reverting a custom workflow to the global one', async () => {
    const user = userEvent.setup();
    const calls = mockProjectWorkflow(true);
    renderWithProviders(<ProjectWorkflow projectId="prj_1" />);

    await user.click(await screen.findByRole('switch', { name: /custom workflow/i }));
    expect(await screen.findByText('Use the global workflow again?')).toBeInTheDocument();
    expect(calls.deletes).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Use global workflow' }));
    await waitFor(() => expect(calls.deletes).toBe(1));
    expect(await screen.findByText(/Inherits the global workflow/)).toBeInTheDocument();
  });
});
