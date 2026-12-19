import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Report } from '@shared/types';
import { CustomizeExportDialog } from '../../src/components/report/CustomizeExportDialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const report: Report = {
  id: 'rpt-1',
  projectId: 'p1',
  source: 'widget',
  title: 'Checkout overlaps',
  status: 'open',
  priority: 'high',
  reporterLocale: 'en',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  metadata: {
    url: 'https://shop.example/checkout',
    browser: { name: 'Chrome', version: '120', userAgent: 'UA' },
    device: { type: 'desktop', os: 'macOS' },
    viewport: { width: 1280, height: 800, devicePixelRatio: 1 },
    timestamp: '2026-12-01T10:00:00.000Z',
  },
  annotations: {
    version: 1,
    pageMarks: [
      {
        fileId: 'file-1',
        filename: 'checkout.png',
        page: {
          url: 'https://shop.example/checkout?step=pay',
          scrollX: 0,
          scrollY: 0,
          viewportWidth: 1280,
          viewportHeight: 800,
          devicePixelRatio: 1,
        },
        marks: [
          {
            number: 1,
            note: 'Button overlaps price',
            rect: { x: 0, y: 0, width: 0.5, height: 0.5 },
            element: { selector: 'button.buy-now', tag: 'button' },
          },
        ],
      },
    ],
  },
};

describe('CustomizeExportDialog', () => {
  it('includes the Live annotation section by default and lets it be turned off', async () => {
    const user = userEvent.setup();
    render(
      <CustomizeExportDialog
        report={report}
        permalink="https://bugpin.example/console/reports/rpt-1"
        open
        onOpenChange={vi.fn()}
      />
    );
    const toggle = screen.getByRole('checkbox', { name: 'Live annotation' });
    expect(toggle).toBeChecked();
    expect(toggle.closest('div.justify-between')).toHaveTextContent('1');
    const preview = () => document.querySelector('pre')!;
    expect(preview()).toHaveTextContent('## Live annotation (1 mark)');
    expect(preview()).toHaveTextContent('button.buy-now');

    await user.click(screen.getByRole('checkbox', { name: 'Strip query strings from URLs' }));
    expect(preview()).not.toHaveTextContent('step=pay');

    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(preview()).not.toHaveTextContent('Live annotation');
    expect(preview()).not.toHaveTextContent('button.buy-now');

    await user.click(within(screen.getByRole('tablist')).getByRole('tab', { name: 'JSON' }));
    expect(preview()).not.toHaveTextContent('pageMarks');
  });
});
