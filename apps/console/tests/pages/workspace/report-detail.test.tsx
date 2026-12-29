import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { http, HttpResponse, delay } from 'msw';
import { Link, Routes, Route } from 'react-router-dom';
import { renderWithProviders, screen, userEvent, waitFor, within } from '../../utils';
import { ReportDetail } from '../../../src/pages/workspace/ReportDetail';
import * as format from '../../../src/lib/format';
import { server } from '../../mocks/server';
import {
  mockConversationMessages,
  mockStaffConversationPortal,
} from '../../mocks/reporter-messages';
import { mockReports, mockUsers, mockWorkflow } from '../../mocks/handlers';
import { ANY_TRANSITION_SOURCE, cloneDefaultWorkflowSettings } from '@shared/workflow';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { toast } from 'sonner';

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function renderReportDetail() {
  return renderWithProviders(
    <Routes>
      <Route path="/reports/:id" element={<ReportDetail />} />
    </Routes>,
    { initialEntries: ['/reports/report-1'] }
  );
}

async function chooseStep(user: ReturnType<typeof userEvent.setup>, name: string | RegExp) {
  await user.click(screen.getByRole('button', { name: /^Status: / }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

describe('ReportDetail', () => {
  it.each([true, false])(
    'describes portal visibility using project activity (%s)',
    async (isActive) => {
      server.use(
        http.get('/api/v2/reports/report-1', () =>
          HttpResponse.json({
            success: true,
            report: { ...mockReports[0], reporterId: 'rptr_jane' },
            files: [],
          })
        ),
        http.get('/api/v2/reports/:id/reporter-messages', () =>
          HttpResponse.json({
            success: true,
            messages: [],
            portal: {
              ...mockStaffConversationPortal,
              portalEnabled: true,
              projectActive: isActive,
              visible: isActive,
            },
          })
        )
      );
      renderReportDetail();
      const expected = isActive
        ? 'Visible to the reporter in the portal'
        : 'Project inactive. The conversation is not visible in the portal.';
      expect(await screen.findByText(expected)).toBeInTheDocument();
      if (!isActive)
        expect(screen.queryByText('Visible to the reporter in the portal')).not.toBeInTheDocument();
    }
  );

  it.each(['editor', 'viewer'] as const)(
    'shows the server portal state to a %s without requesting admin-only settings',
    async (role) => {
      const adminRequests: string[] = [];
      server.use(
        http.get('/api/v2/auth/me', () =>
          HttpResponse.json({ success: true, authenticated: true, user: mockUsers[role] })
        ),
        http.get('/api/v2/settings', ({ request }) => {
          adminRequests.push(new URL(request.url).pathname);
          return HttpResponse.json({ success: false }, { status: 403 });
        }),
        http.get('/api/v2/projects/:id', ({ request }) => {
          adminRequests.push(new URL(request.url).pathname);
          return HttpResponse.json({ success: false }, { status: 403 });
        }),
        http.get('/api/v2/integrations', ({ request }) => {
          adminRequests.push(new URL(request.url).pathname);
          return HttpResponse.json({ success: false }, { status: 403 });
        }),
        http.get('/api/v2/reports/report-1', () =>
          HttpResponse.json({
            success: true,
            report: { ...mockReports[0], reporterId: 'rptr_jane' },
            files: [],
          })
        ),
        http.get('/api/v2/reports/:id/reporter-messages', () =>
          HttpResponse.json({
            success: true,
            messages: [],
            portal: {
              ...mockStaffConversationPortal,
              portalEnabled: true,
              visible: true,
              messagingEnabled: role === 'editor',
            },
          })
        )
      );
      renderReportDetail();
      expect(await screen.findByText('Visible to the reporter in the portal')).toBeInTheDocument();
      if (role === 'viewer')
        expect(screen.getByText(/Messaging is disabled for this project/)).toBeInTheDocument();
      else expect(screen.getByRole('textbox', { name: 'Message to reporter' })).toBeInTheDocument();
      expect(adminRequests).toEqual([]);
    }
  );

  it('acknowledges reporter activity when the conversation is shown and refreshes its indicator', async () => {
    let active = true;
    let acknowledgements = 0;
    server.use(
      http.get('/api/v2/reports/report-1', () =>
        HttpResponse.json({
          success: true,
          report: {
            ...mockReports[0],
            hasNewReporterActivity: active,
            lastReporterActivityAt: '2026-11-09T10:00:00.000Z',
          },
          files: [],
        })
      ),
      http.post('/api/v2/reports/report-1/reporter-activity/seen', async ({ request }) => {
        expect(await request.json()).toEqual({
          lastReporterActivityAt: '2026-11-09T10:00:00.000Z',
        });
        acknowledgements++;
        active = false;
        return HttpResponse.json({ success: true });
      })
    );
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );
    await waitFor(() => expect(acknowledgements).toBe(1));
    await waitFor(() =>
      expect(screen.queryByRole('img', { name: 'New reporter activity' })).not.toBeInTheDocument()
    );
    expect(acknowledgements).toBe(1);
  });

  it('shows the Owner field and refreshes it after removal', async () => {
    let hasOwner = true;
    server.use(
      http.get('/api/v2/reports/report-1', () =>
        HttpResponse.json({
          success: true,
          report: {
            ...mockReports[0],
            reporterId: hasOwner ? 'rptr_jane' : undefined,
            owner: {
              reporterId: hasOwner ? 'rptr_jane' : null,
              claimableEmail: null,
              correspondentEmail: 'contact@example.com',
              reporter: hasOwner
                ? {
                    id: 'rptr_jane',
                    email: 'jane@example.com',
                    displayName: 'Jane',
                    lastLoginAt: null,
                  }
                : null,
            },
          },
          files: [],
        })
      ),
      http.delete('/api/v2/reports/report-1/owner', () => {
        hasOwner = false;
        return HttpResponse.json({ success: true });
      })
    );
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );
    expect(await screen.findByText('j***@example.com')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Remove owner' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove owner' })
    );
    expect(await screen.findByText('No owner')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove owner' })).not.toBeInTheDocument();
  });

  beforeEach(() => vi.clearAllMocks());
  it('places the conversation after Description and keeps it enabled when update emails are off', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );
    const conversation = await screen.findByRole('region', { name: 'Conversation' });
    const description = screen.getByText('The submit button does not respond to clicks');
    expect(
      description.compareDocumentPosition(conversation) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(conversation.parentElement?.parentElement).toContainElement(description);
    expect(screen.getByRole('textbox', { name: 'Message to reporter' })).toBeInTheDocument();
  });

  it('refreshes Recent after deletion even when the report view was already recorded', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderReportDetail();
    const key = ['viewed-reports'];
    queryClient.setQueryDefaults(key, { gcTime: Infinity });
    queryClient.setQueryData(key, [mockReports[0]]);
    await waitFor(() => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
    queryClient.setQueryData(key, [mockReports[0]]);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    await user.click(dialog.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true));
  });

  it('sends a resolution message through the shared conversation and refreshes the thread', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const sent: unknown[] = [];
    let messages: typeof mockConversationMessages = [];
    server.use(
      http.get('/api/v2/reports/:id/reporter-messages', () =>
        HttpResponse.json({ success: true, messages })
      ),
      http.post('/api/v2/reports/:id/reporter-messages', async ({ request }) => {
        const body = (await request.json()) as { message: string; ccSender: boolean };
        sent.push(body);
        await pending;
        const message = { ...mockConversationMessages[0], message: body.message, files: [] };
        messages = [message];
        return HttpResponse.json({ success: true, reporterMessage: message });
      })
    );
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );
    await screen.findByRole('region', { name: 'Conversation' });
    await chooseStep(user, /Resolved/);
    await user.click(
      await screen.findByRole('button', { name: 'Send a message to the reporter?' })
    );
    await user.type(
      screen.getByPlaceholderText('Optional message to send to the reporter...'),
      'Resolved with a workaround'
    );
    await user.click(screen.getAllByRole('checkbox', { name: 'Send me a copy' })[1]);
    await user.click(screen.getAllByRole('button', { name: 'Send Message' })[1]);
    await waitFor(() =>
      expect(sent).toEqual([{ message: 'Resolved with a workaround', ccSender: true }])
    );
    expect(
      screen.getByPlaceholderText('Optional message to send to the reporter...')
    ).toBeDisabled();
    expect(screen.getAllByRole('checkbox', { name: 'Send me a copy' })[1]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel message' })).toBeDisabled();
    finish();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Cancel message' })).not.toBeInTheDocument()
    );
    expect(await screen.findByText('Resolved with a workaround')).toBeInTheDocument();
  });

  it('edits the resolution draft without reformatting report and conversation dates', async () => {
    server.use(
      http.get('/api/v2/reports/:id/reporter-messages', () =>
        HttpResponse.json({ success: true, messages: mockConversationMessages })
      )
    );
    const formatDateTime = vi.spyOn(format, 'formatDateTime');
    const user = userEvent.setup();
    renderReportDetail();
    await screen.findByText(mockConversationMessages[1].message);
    await chooseStep(user, /Resolved/);
    await user.click(
      await screen.findByRole('button', { name: 'Send a message to the reporter?' })
    );
    const input = screen.getByPlaceholderText('Optional message to send to the reporter...');
    const send = screen.getAllByRole('button', { name: 'Send Message' })[1];
    expect(send).toBeDisabled();
    expect(formatDateTime).toHaveBeenCalledWith(mockReports[0].createdAt);
    expect(formatDateTime).toHaveBeenCalledWith(mockConversationMessages[1].createdAt);

    // Keep the measurement synchronous so unrelated query notifications cannot affect it.
    formatDateTime.mockClear();
    fireEvent.change(input, { target: { value: 'Fixed' } });
    fireEvent.change(input, { target: { value: 'Fixed!' } });
    expect(input).toHaveValue('Fixed!');
    expect(send).toBeEnabled();
    expect(formatDateTime).not.toHaveBeenCalled();
  });

  it('keeps the resolution draft across updates and collapsed Details until explicitly canceled', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderReportDetail();
    await screen.findByRole('region', { name: 'Conversation' });
    await chooseStep(user, /Resolved/);
    const prompt = 'Send a message to the reporter?';
    const placeholder = 'Optional message to send to the reporter...';
    await user.click(await screen.findByRole('button', { name: prompt }));
    const input = screen.getByPlaceholderText(placeholder);
    await user.type(input, '  ');
    expect(screen.getAllByRole('button', { name: 'Send Message' })[1]).toBeDisabled();
    await user.type(input, 'Fixed');
    await user.click(screen.getAllByRole('checkbox', { name: 'Send me a copy' })[1]);

    queryClient.setQueryData(['reporterMessages', 'report-1'], {
      messages: mockConversationMessages,
      portal: mockStaffConversationPortal,
    });
    expect(await screen.findByText(mockConversationMessages[1].message)).toBeInTheDocument();
    expect(input).toHaveValue('  Fixed');
    const details = screen.getByRole('button', { name: 'Details' });
    await user.click(details);
    expect(screen.queryByPlaceholderText(placeholder)).not.toBeInTheDocument();
    await user.click(details);
    expect(screen.getByPlaceholderText(placeholder)).toHaveValue('  Fixed');
    expect(screen.getAllByRole('button', { name: 'Send Message' })[1]).toBeEnabled();
    expect(screen.getAllByRole('checkbox', { name: 'Send me a copy' })[1]).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Cancel message' }));
    await user.click(screen.getByRole('button', { name: prompt }));
    expect(screen.getByPlaceholderText(placeholder)).toHaveValue('');
    expect(screen.getAllByRole('button', { name: 'Send Message' })[1]).toBeDisabled();
    expect(screen.getAllByRole('checkbox', { name: 'Send me a copy' })[1]).toBeChecked();
  });

  it('offers the resolution message when a custom resolved status is chosen', async () => {
    const workflow = cloneDefaultWorkflowSettings();
    workflow.statuses.push({
      id: 'fixed',
      label: 'Fixed',
      category: 'resolved',
      color: 'emerald',
      icon: 'circle-check',
    });
    workflow.transitions.push({
      id: 'any_to_fixed',
      from: ANY_TRANSITION_SOURCE,
      to: 'fixed',
    });
    server.use(
      http.get('/api/v2/settings/workflow', () => HttpResponse.json({ success: true, workflow }))
    );
    const user = userEvent.setup();
    renderReportDetail();
    await screen.findByRole('region', { name: 'Conversation' });

    expect(
      screen.queryByRole('button', { name: 'Send a message to the reporter?' })
    ).not.toBeInTheDocument();
    await chooseStep(user, 'Move to Fixed');

    expect(
      await screen.findByRole('button', { name: 'Send a message to the reporter?' })
    ).toBeInTheDocument();
  });

  it('isolates resolution failures from the composer and resets them on report navigation', async () => {
    server.use(
      http.post('/api/v2/reports/:id/reporter-messages', async () => {
        await delay(100);
        return HttpResponse.json({ message: 'Resolution delivery failed' }, { status: 400 });
      })
    );
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route
          path="/reports/:id"
          element={
            <>
              <Link to="/reports/report-3">Next report</Link>
              <ReportDetail />
            </>
          }
        />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );
    const conversation = await screen.findByRole('region', { name: 'Conversation' });
    await user.type(within(conversation).getByRole('textbox'), 'Composer draft');
    await chooseStep(user, /Resolved/);
    await user.click(
      await screen.findByRole('button', { name: 'Send a message to the reporter?' })
    );
    await user.type(
      screen.getByPlaceholderText('Optional message to send to the reporter...'),
      'Resolution draft'
    );
    await user.click(screen.getAllByRole('button', { name: 'Send Message' })[1]);
    expect(within(conversation).getByRole('textbox')).toBeEnabled();
    expect(within(conversation).getByRole('button', { name: 'Send Message' })).toBeEnabled();
    expect(await screen.findByText('Resolution delivery failed')).toBeInTheDocument();
    expect(within(conversation).queryByText('Resolution delivery failed')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Optional message to send to the reporter...')).toHaveValue(
      'Resolution draft'
    );
    expect(within(conversation).getByRole('textbox')).toHaveValue('Composer draft');
    expect(toast.error).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: 'Next report' }));
    await screen.findByText(mockReports[2].title);
    expect(screen.queryByText('Resolution delivery failed')).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText('Optional message to send to the reporter...')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message to reporter' })).toHaveValue('');
    await chooseStep(user, /Resolved/);
    await user.click(
      await screen.findByRole('button', { name: 'Send a message to the reporter?' })
    );
    expect(screen.getByPlaceholderText('Optional message to send to the reporter...')).toHaveValue(
      ''
    );
    expect(screen.queryByText('Resolution delivery failed')).not.toBeInTheDocument();
  });

  it('records the report as recently viewed once it loads', async () => {
    const viewed: string[] = [];
    server.use(
      http.post('/api/v2/reports/:id/views', ({ params }) => {
        viewed.push(String(params.id));
        return HttpResponse.json({ success: true });
      })
    );
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );

    expect(await screen.findByText('Button not working')).toBeInTheDocument();
    await waitFor(() => expect(viewed).toEqual(['report-1']));
  });

  it('auto-saves status and priority changes inline', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );

    expect(await screen.findByText('Button not working')).toBeInTheDocument();
    expect(screen.getByText('Editor User')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();

    const [prioritySelect] = screen.getAllByRole('combobox');

    await chooseStep(user, /Resolved/);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Report updated successfully');
    });

    await user.click(prioritySelect);
    await user.click(await screen.findByText('Low'));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledTimes(2);
    });
  });

  it('offers the named steps of the workflow and nothing else', async () => {
    const user = userEvent.setup();
    renderReportDetail();
    await user.click(await screen.findByRole('button', { name: 'Status: Open' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Start workIn Progress',
      'ResolveResolved',
      'CloseClosed',
    ]);
  });

  it('asks for a reason before a step that needs one', async () => {
    const workflow = structuredClone(mockWorkflow);
    workflow.transitions = workflow.transitions.map((transition) =>
      transition.id === 'open_to_closed' ? { ...transition, requiresReason: true } : transition
    );
    const sent: unknown[] = [];
    server.use(
      http.get('/api/v2/settings/workflow', () => HttpResponse.json({ success: true, workflow })),
      http.patch('/api/v2/reports/:id', async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ success: true, report: {} });
      })
    );
    const user = userEvent.setup();
    renderReportDetail();
    await screen.findByRole('button', { name: 'Status: Open' });

    await chooseStep(user, /Close/);
    let dialog = await screen.findByRole('dialog', { name: 'Close' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toEqual([]);
    expect(screen.getByRole('button', { name: 'Status: Open' })).toBeInTheDocument();

    await chooseStep(user, /Close/);
    dialog = await screen.findByRole('dialog', { name: 'Close' });
    await user.type(within(dialog).getByLabelText('Reason'), ' Duplicate {Enter}');
    fireEvent.submit(dialog.querySelector('form')!);
    await waitFor(() => expect(sent).toEqual([{ status: 'closed', reason: 'Duplicate' }]));
  });

  it('drops an open reason request when another report opens', async () => {
    const workflow = structuredClone(mockWorkflow);
    for (const transition of workflow.transitions) transition.requiresReason = true;
    const sent: string[] = [];
    server.use(
      http.get('/api/v2/settings/workflow', () => HttpResponse.json({ success: true, workflow })),
      http.patch('/api/v2/reports/:id', ({ params }) => {
        sent.push(String(params.id));
        return HttpResponse.json({ success: true, report: {} });
      })
    );
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Link to="/reports/report-1">First</Link>
        <Link to="/reports/report-3">Third</Link>
        <Routes>
          <Route path="/reports/:id" element={<ReportDetail />} />
        </Routes>
      </>,
      { initialEntries: ['/reports/report-3'] }
    );
    // Both reports are loaded once, so that switching shows no loading state in between.
    await screen.findByRole('heading', { name: mockReports[2]!.title });
    await user.click(screen.getByRole('link', { name: 'First' }));
    await screen.findByRole('heading', { name: mockReports[0]!.title });
    await chooseStep(user, /Close/);
    await screen.findByRole('dialog', { name: 'Close' });

    // The dialog covers the page, so this stands in for the browser's back button.
    fireEvent.click(screen.getByRole('link', { name: 'Third', hidden: true }));
    await screen.findByRole('heading', { name: mockReports[2]!.title });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it('rolls the status back and asks for the reason when another field changed meanwhile', async () => {
    let answerStatus!: () => void;
    const statusAnswered = new Promise<void>((resolve) => {
      answerStatus = resolve;
    });
    const sent: unknown[] = [];
    server.use(
      http.patch('/api/v2/reports/:id', async ({ request }) => {
        const body = (await request.json()) as { status?: string };
        sent.push(body);
        if (!body.status) return HttpResponse.json({ success: true, report: {} });
        await statusAnswered;
        return HttpResponse.json(
          { success: false, error: 'TRANSITION_REASON_REQUIRED', message: 'Needs a reason' },
          { status: 400 }
        );
      })
    );
    const user = userEvent.setup();
    renderReportDetail();
    await screen.findByRole('button', { name: 'Status: Open' });
    await chooseStep(user, /Close/);
    expect(await screen.findByRole('button', { name: 'Status: Closed' })).toBeInTheDocument();
    await user.click(screen.getAllByRole('combobox')[0]!);
    await user.click(await screen.findByText('Low'));
    await waitFor(() => expect(sent).toEqual([{ status: 'closed' }, { priority: 'low' }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    answerStatus();
    const dialog = await screen.findByRole('dialog', { name: 'Close' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Status: Open' })).toBeInTheDocument();
  });

  it('asks for a reason when only the server knows that the step needs one', async () => {
    const sent: unknown[] = [];
    server.use(
      http.patch('/api/v2/reports/:id', async ({ request }) => {
        const body = (await request.json()) as { reason?: string };
        sent.push(body);
        return body.reason
          ? HttpResponse.json({ success: true, report: {} })
          : HttpResponse.json(
              { success: false, error: 'TRANSITION_REASON_REQUIRED', message: 'Needs a reason' },
              { status: 400 }
            );
      })
    );
    const user = userEvent.setup();
    renderReportDetail();
    await screen.findByRole('button', { name: 'Status: Open' });
    await chooseStep(user, /Close/);
    const dialog = await screen.findByRole('dialog', { name: 'Close' });
    await user.type(within(dialog).getByLabelText('Reason'), 'Duplicate');
    fireEvent.submit(dialog.querySelector('form')!);
    await waitFor(() =>
      expect(sent).toEqual([{ status: 'closed' }, { status: 'closed', reason: 'Duplicate' }])
    );
  });

  it('auto-saves assignee changes inline', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );

    expect(await screen.findByText('Button not working')).toBeInTheDocument();

    const assigneeSelect = screen.getAllByRole('combobox')[1];
    await user.click(assigneeSelect);
    await user.click(await screen.findByText('Admin User'));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Report updated successfully');
    });
  });

  it('shows media lightbox and video previews', async () => {
    server.use(
      http.get('/api/v2/reports/:id', ({ params }) => {
        const report = mockReports.find((item) => item.id === params.id);
        return HttpResponse.json({
          success: true,
          report,
          files: [
            {
              id: 'file-1',
              mimeType: 'image/png',
              filename: 'screen.png',
              width: 800,
              height: 600,
              sizeBytes: 1048576,
              capturedAt: '2026-11-08T14:00:00Z',
            },
            {
              id: 'file-2',
              mimeType: 'video/mp4',
              filename: 'clip.mp4',
              width: 1920,
              height: 1080,
              durationMs: 24000,
              sizeBytes: 2097152,
              recordingQuality: 'high',
              capturedAt: '2026-11-08T14:01:00Z',
            },
          ],
        });
      })
    );

    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );

    expect(await screen.findByText('Media (2)')).toBeInTheDocument();
    const video = document.querySelector('video');
    expect(video).toHaveAttribute('preload', 'metadata');
    expect(video).toHaveClass('max-h-50');
    expect(video).toHaveClass('object-contain');
    const imageFooter = screen.getByText('800 x 600 · 1.0 MB').parentElement;
    const videoFooter = screen.getByText('High · 1920 x 1080 · 0:24 · 2.0 MB').parentElement;
    expect(imageFooter).toHaveClass('text-xs', 'text-muted-foreground', 'border-t', 'flex-wrap');
    expect(videoFooter?.className).toBe(imageFooter?.className);
    const imageButton = screen.getByRole('img', { name: 'screen.png' }).closest('button');
    expect(imageButton).toHaveClass(
      'relative',
      'block',
      'focus-visible:outline-2',
      'focus-visible:-outline-offset-2',
      'focus-visible:outline-primary'
    );
    Object.defineProperties(video, {
      videoWidth: { value: 1280, configurable: true },
      videoHeight: { value: 720, configurable: true },
      duration: { value: 65, configurable: true },
    });
    fireEvent.loadedMetadata(video!);
    expect(screen.getByText('High · 1280 x 720 · 1:05 · 2.0 MB')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'screen.png' })).toHaveClass('max-h-50');

    await user.click(screen.getByRole('img', { name: 'screen.png' }));
    expect(await screen.findByText('Open in new tab')).toBeInTheDocument();
  });

  it('badges marked screenshots with their mark count and opens the Live annotation panel', async () => {
    const page = {
      url: 'https://shop.example/checkout',
      scrollX: 0,
      scrollY: 0,
      viewportWidth: 1280,
      viewportHeight: 800,
      devicePixelRatio: 1,
    };
    const rect = { x: 0, y: 0, width: 0.5, height: 0.5 };
    const image = (id: string, filename: string) => ({
      id,
      mimeType: 'image/png',
      filename,
      width: 800,
      height: 600,
      sizeBytes: 1024,
    });
    server.use(
      http.get('/api/v2/reports/:id', () =>
        HttpResponse.json({
          success: true,
          report: {
            ...mockReports[0],
            annotations: {
              version: 1,
              pageMarks: [
                {
                  fileId: 'file-1',
                  filename: 'one.png',
                  page,
                  marks: [{ number: 1, note: 'Only mark', rect }],
                },
                {
                  fileId: 'file-3',
                  filename: 'three.png',
                  page,
                  marks: [1, 2, 3].map((number) => ({
                    number,
                    rect,
                    element: { selector: `#item-${number}`, tag: 'li' },
                  })),
                },
              ],
            },
          },
          files: [
            image('file-1', 'one.png'),
            image('file-2', 'two.png'),
            image('file-3', 'three.png'),
          ],
        })
      )
    );
    const user = userEvent.setup();
    renderReportDetail();

    expect(await screen.findByText('Media (3)')).toBeInTheDocument();
    const thumbnail = (name: string) => screen.getByRole('img', { name }).closest('button')!;
    expect(within(thumbnail('one.png')).getByText('1 mark')).toBeInTheDocument();
    expect(within(thumbnail('three.png')).getByText('3 marks')).toBeInTheDocument();
    expect(within(thumbnail('two.png')).queryByText(/marks?$/)).not.toBeInTheDocument();

    await user.click(thumbnail('three.png'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Live annotation' })).toBeInTheDocument();
    expect(
      within(within(dialog).getByRole('list', { name: 'Marks' })).getAllByRole('listitem')
    ).toHaveLength(3);
    expect(within(dialog).getByText('#item-2')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(thumbnail('two.png'));
    const plain = await screen.findByRole('dialog');
    expect(within(plain).queryByRole('heading', { name: 'Live annotation' })).toBeNull();
  });

  it('renders not found state when report is missing', async () => {
    server.use(
      http.get('/api/v2/reports/:id', () => {
        return HttpResponse.json({ success: false, message: 'Report not found' }, { status: 404 });
      })
    );

    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/missing'] }
    );

    expect(await screen.findByText('Report not found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Reports' })).toBeInTheDocument();
  });

  it('goes back to the page the report was opened from', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
        <Route path="/" element={<p>Dashboard page</p>} />
      </Routes>,
      {
        initialEntries: [
          {
            pathname: '/reports/report-1',
            state: { reportOrigin: { path: '/', label: 'Dashboard' } },
          },
        ],
      }
    );

    await user.click(await screen.findByRole('button', { name: 'Back to Dashboard' }));
    expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
  });

  it('ignores an origin that points off the console', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      {
        initialEntries: [
          {
            pathname: '/reports/report-1',
            state: { reportOrigin: { path: '//evil.example', label: 'Elsewhere' } },
          },
        ],
      }
    );

    expect(await screen.findByRole('button', { name: 'Back to Reports' })).toBeInTheDocument();
  });

  it('retries GitHub sync when status is error', async () => {
    server.use(
      http.get('/api/v2/reports/:id', ({ params }) => {
        const report = mockReports.find((item) => item.id === params.id);
        return HttpResponse.json({
          success: true,
          report: { ...report, githubSyncStatus: 'error', githubSyncError: 'Rate limit' },
          files: [],
        });
      })
    );

    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-1'] }
    );

    expect(await screen.findByText('Sync failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /retry sync/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Sync retry initiated');
    });
  });

  it('renders manual reports without empty environment placeholders', async () => {
    server.use(
      http.get('/api/v2/reports/:id', () => {
        return HttpResponse.json({
          success: true,
          report: {
            ...mockReports[2],
            source: 'manual',
            metadata: {
              timestamp: '2024-01-16T08:00:00Z',
              manualContext: {
                channel: 'email',
                submittedByUserId: 'user-1',
              },
            },
          },
          files: [],
        });
      })
    );

    renderWithProviders(
      <Routes>
        <Route path="/reports/:id" element={<ReportDetail />} />
      </Routes>,
      { initialEntries: ['/reports/report-3'] }
    );

    expect(await screen.findByText('Form validation issue')).toBeInTheDocument();
    expect(screen.getAllByText('manual')[0]).toBeInTheDocument();
    expect(screen.getByText('Manual Report')).toBeInTheDocument();
    expect(screen.queryByText('Environment')).not.toBeInTheDocument();
  });
});

it('pre-checks resolution access, preserves the draft on cancel, and sends explicit confirmation', async () => {
  const sent: unknown[] = [];
  server.use(
    http.get('/api/v2/reports/:id/reporter-messages', () =>
      HttpResponse.json({
        success: true,
        messages: [],
        portal: { ...mockStaffConversationPortal, requiresPortalAccessConfirmation: true },
      })
    ),
    http.post('/api/v2/reports/:id/reporter-messages', async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({ success: true, reporterMessage: mockConversationMessages[0] });
    })
  );
  const user = userEvent.setup();
  renderWithProviders(
    <Routes>
      <Route path="/reports/:id" element={<ReportDetail />} />
    </Routes>,
    { initialEntries: ['/reports/report-1'] }
  );
  await screen.findByRole('region', { name: 'Conversation' });
  await chooseStep(user, /Resolved/);
  await user.click(await screen.findByRole('button', { name: 'Send a message to the reporter?' }));
  await user.type(
    screen.getByPlaceholderText('Optional message to send to the reporter...'),
    'Resolution draft'
  );
  await user.click(screen.getAllByRole('button', { name: 'Send Message' })[1]);
  let dialog = await screen.findByRole('dialog', { name: 'Grant portal access?' });
  expect(sent).toEqual([]);
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByPlaceholderText('Optional message to send to the reporter...')).toHaveValue(
    'Resolution draft'
  );
  await user.type(
    screen.getByPlaceholderText('Optional message to send to the reporter...'),
    ' edited  '
  );
  await user.click(screen.getAllByRole('button', { name: 'Send Message' })[1]);
  dialog = await screen.findByRole('dialog', { name: 'Grant portal access?' });
  await user.click(within(dialog).getByRole('button', { name: 'Grant access and send' }));
  await waitFor(() =>
    expect(sent).toEqual([
      { message: 'Resolution draft edited', ccSender: false, confirmPortalAccess: true },
    ])
  );
});

it('suppresses the expected resolution confirmation error and resets it on cancel', async () => {
  let sends = 0;
  server.use(
    http.post('/api/v2/reports/:id/reporter-messages', () => {
      sends++;
      return HttpResponse.json(
        { error: 'CONFIRMATION_REQUIRED', message: 'Expected confirmation control flow' },
        { status: 409 }
      );
    })
  );
  const user = userEvent.setup();
  renderWithProviders(
    <Routes>
      <Route path="/reports/:id" element={<ReportDetail />} />
    </Routes>,
    { initialEntries: ['/reports/report-1'] }
  );
  await screen.findByRole('region', { name: 'Conversation' });
  await chooseStep(user, /Resolved/);
  await user.click(await screen.findByRole('button', { name: 'Send a message to the reporter?' }));
  await user.type(
    screen.getByPlaceholderText('Optional message to send to the reporter...'),
    'Resolution draft'
  );
  await user.click(screen.getAllByRole('button', { name: 'Send Message' })[1]);
  const dialog = await screen.findByRole('dialog', { name: 'Grant portal access?' });
  expect(screen.queryByText('Expected confirmation control flow')).not.toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(sends).toBe(1);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText('Optional message to send to the reporter...')).toHaveValue(
    'Resolution draft'
  );
});

it.each(['editor', 'viewer'] as const)(
  'shows shared review to %s without reviewing on open',
  async (role) => {
    const reviews: unknown[] = [];
    server.use(
      http.get('/api/v2/auth/me', () =>
        HttpResponse.json({ success: true, authenticated: true, user: mockUsers[role] })
      ),
      http.get('/api/v2/reports/report-1', () =>
        HttpResponse.json({
          success: true,
          report: {
            ...mockReports[0],
            status: null,
            priority: null,
            rating: 3,
            reviewedAt: reviews.length ? '2026-02-01T10:00:00Z' : undefined,
          },
          files: [],
        })
      ),
      http.post('/api/v2/reports/feedback/review', async ({ request }) => {
        reviews.push(await request.json());
        return HttpResponse.json({ success: true, changed: 1 });
      })
    );
    renderReportDetail();
    expect(await screen.findByText('3 / 5')).toBeVisible();
    expect(screen.getByText('New')).toBeVisible();
    expect(reviews).toEqual([]);
    expect(screen.queryByText('Assignee')).not.toBeInTheDocument();
    if (role === 'viewer') {
      expect(screen.queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
      return;
    }
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Mark reviewed' }));
    expect(await screen.findByRole('button', { name: 'Return to New' })).toBeVisible();
    expect(reviews).toEqual([{ ids: ['report-1'], reviewed: true }]);
  }
);

it('confirms permanent promotion and allows clearing the prefilled description', async () => {
  let body: unknown;
  server.use(
    http.get('/api/v2/reports/report-1', () =>
      HttpResponse.json({
        success: true,
        report: {
          ...mockReports[0],
          originalDestination: 'feedback',
          description: 'Original text',
          categoryId: 'feedback',
          status: null,
          priority: 'high',
        },
        files: [],
      })
    ),
    http.post('/api/v2/reports/report-1/promote', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ success: true });
    })
  );
  const user = userEvent.setup();
  renderReportDetail();
  await user.click(await screen.findByRole('button', { name: 'Promote to report' }));
  expect(await screen.findByText(/Promotion is permanent/)).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('High');
  const description = screen.getByLabelText('Description');
  expect(description).toHaveValue('Original text');
  await user.clear(description);
  await user.click(screen.getByRole('button', { name: 'Confirm promotion' }));
  await waitFor(() =>
    expect(body).toMatchObject({
      title: mockReports[0].title,
      description: '',
      categoryId: 'feedback',
    })
  );
});
