import { describe, it, expect, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { DEFAULT_WORKFLOW_SETTINGS } from '@shared/workflow';
import { useStatusChange } from '../../src/components/report/useStatusChange';
import { server } from '../mocks/server';
import { renderWithProviders } from '../utils';

describe('useStatusChange', () => {
  it('keeps an open reason dialog when another change is sent back for a reason', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/v2/settings/workflow', () =>
        HttpResponse.json({
          success: true,
          workflow: {
            ...DEFAULT_WORKFLOW_SETTINGS,
            transitions: [
              { id: 'reject', from: 'open', to: 'closed', label: 'Reject', requiresReason: true },
            ],
          },
        })
      )
    );
    let hook: ReturnType<typeof useStatusChange> | undefined;
    function Harness() {
      hook = useStatusChange();
      return hook.reasonDialog;
    }
    renderWithProviders(<Harness />);
    const report = { projectId: 'project-1', status: 'open' };
    await waitFor(() => expect(hook?.needsReason([report], 'closed')).toBe(true));

    const sendOpen = vi.fn();
    const sendLate = vi.fn();
    act(() => hook?.changeStatus([report], 'closed', sendOpen));
    await user.type(screen.getByLabelText('Reason'), 'Duplicate');
    act(() => {
      const error = { response: { data: { error: 'TRANSITION_REASON_REQUIRED' } } };
      hook?.retryWithReason(error, [{ ...report, title: 'Late one' }], 'closed', sendLate);
    });
    expect(screen.getByLabelText('Reason')).toHaveValue('Duplicate');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    expect(sendOpen).toHaveBeenCalledExactlyOnceWith('Duplicate');
    expect(sendLate).not.toHaveBeenCalled();

    expect(screen.getByText(/"Late one" needs a reason/)).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveValue('');
    await user.type(screen.getByLabelText('Reason'), 'Spam');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    expect(sendLate).toHaveBeenCalledExactlyOnceWith('Spam');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
