import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { StoredPageMarkGroup } from '@shared/types';
import { ImageLightbox } from '../../src/components/report/ImageLightbox';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const group: StoredPageMarkGroup = {
  fileId: 'file-1',
  filename: 'checkout.png',
  page: {
    url: 'https://shop.example/checkout',
    scrollX: 0,
    scrollY: 0,
    viewportWidth: 1280,
    viewportHeight: 800,
    devicePixelRatio: 1,
  },
  marks: [
    {
      number: 2,
      note: 'Whole page is blurry',
      rect: { x: 0, y: 0, width: 1, height: 1 },
    },
    {
      number: 1,
      note: 'Button overlaps price',
      rect: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 },
      element: {
        selector: 'button.buy-now',
        shadowHostSelectors: ['shop-app', 'checkout-panel'],
        tag: 'button',
        text: '<b>Buy now</b>',
        testAttribute: { name: 'data-testid', value: 'buy-now' },
      },
    },
  ],
};

type ObserverCallback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;
let observers: ObserverCallback[] = [];
const OriginalResizeObserver = globalThis.ResizeObserver;

class TestResizeObserver {
  constructor(callback: ObserverCallback) {
    observers.push(callback);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

function resize(width: number, height: number) {
  act(() => {
    for (const callback of observers) {
      callback(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        {} as unknown as ResizeObserver
      );
    }
  });
}

function lightboxImage(fileId = 'file-1', pageMarks: StoredPageMarkGroup | null = group) {
  return {
    url: `/api/v2/reports/r1/files/${fileId}`,
    filename: `${fileId}.png`,
    pageMarks,
    naturalSize: { width: 800, height: 600 },
  };
}

function renderLightbox(pageMarks: StoredPageMarkGroup | null = group) {
  return render(<ImageLightbox image={lightboxImage('file-1', pageMarks)} onClose={vi.fn()} />);
}

/** Like the report page: the lightbox stays mounted and closing sets the image to null */
function renderReopenableLightbox() {
  const onClose = vi.fn();
  const view = render(<ImageLightbox image={lightboxImage()} onClose={onClose} />);
  // The mark rects render once the image area has a size.
  resize(800, 600);
  const show = (fileId: string | null) => {
    view.rerender(
      <ImageLightbox image={fileId ? lightboxImage(fileId) : null} onClose={onClose} />
    );
    resize(800, 600);
  };
  return { onClose, show };
}

function rows() {
  return within(screen.getByRole('list', { name: 'Marks' })).getAllByRole('listitem');
}

function expectNoActiveMark() {
  expect(document.querySelectorAll('[data-active]')).toHaveLength(0);
}

beforeEach(() => {
  observers = [];
  globalThis.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
});

afterEach(() => {
  globalThis.ResizeObserver = OriginalResizeObserver;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('Live annotation lightbox', () => {
  it('shows the side panel with the page URL and one row per mark in number order', () => {
    renderLightbox();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Live annotation' })).toBeInTheDocument();
    expect(within(dialog).getByText('https://shop.example/checkout')).toBeInTheDocument();

    const rows = within(screen.getByRole('list', { name: 'Marks' })).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Mark 1', 'Mark 2']);

    const element = within(rows[0]);
    expect(element.getByText('Button overlaps price')).toBeInTheDocument();
    expect(element.getByText('button')).toHaveClass('font-mono');
    expect(element.getByText('data-testid="buy-now"')).toBeInTheDocument();
    // Untrusted page text renders as text, never as markup.
    expect(element.getByText('“<b>Buy now</b>”')).toHaveClass('truncate');
    expect(rows[0].querySelector('b')).toBeNull();
    expect(element.getByText('shop-app › checkout-panel')).toHaveClass('break-all');
    expect(element.getByText('button.buy-now').parentElement).toHaveClass('font-mono');
    expect(element.getByRole('button', { name: 'Copy selector of mark 1' })).toHaveTextContent(
      'Copy'
    );

    const region = within(rows[1]);
    expect(region.getByText('Whole page is blurry')).toBeInTheDocument();
    expect(region.getByText('Region')).toBeInTheDocument();
    expect(region.queryByRole('button')).not.toBeInTheDocument();
  });

  it('stacks the panel below the image on narrow screens and beside it on wide ones', () => {
    renderLightbox();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('flex-col', 'lg:flex-row', 'overflow-y-auto');
    const panel = within(dialog).getByRole('complementary', { name: 'Live annotation' });
    expect(panel).toHaveClass('lg:w-96');
    const image = within(dialog).getByRole('img', { name: 'Full size screenshot' });
    expect(image.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders no note paragraph for a whitespace-only note', () => {
    renderLightbox({
      ...group,
      marks: [{ number: 1, note: ' \n\t ', rect: { x: 0, y: 0, width: 1, height: 1 } }],
    });
    const row = screen.getByRole('listitem', { name: 'Mark 1' });
    expect(row.querySelector('p.whitespace-pre-wrap')).toBeNull();
    expect(within(row).getByText('Region')).toBeInTheDocument();
  });

  it('renders no text snippet for whitespace-only element text', () => {
    renderLightbox({
      ...group,
      marks: [
        {
          number: 1,
          rect: { x: 0, y: 0, width: 1, height: 1 },
          element: { selector: 'span.empty', tag: 'span', text: ' \n\t ' },
        },
      ],
    });
    const row = screen.getByRole('listitem', { name: 'Mark 1' });
    expect(row.querySelector('p.truncate')).toBeNull();
    expect(within(row).getByText('span.empty')).toBeInTheDocument();
  });

  it('shows no panel for an unmarked image', () => {
    renderLightbox(null);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('img', { name: 'Full size screenshot' })).toHaveClass(
      'object-contain'
    );
    expect(within(dialog).queryByRole('heading', { name: 'Live annotation' })).toBeNull();
    expect(within(dialog).queryByRole('complementary')).toBeNull();
    expect(dialog).not.toHaveClass('lg:flex-row');
  });

  it('fits the overlay frame to the rendered image at any container size', () => {
    renderLightbox();
    const frame = screen.getByTestId('marked-image-frame');
    const image = within(frame).getByRole('img', { name: 'Full size screenshot' });

    resize(1000, 500);
    expect(parseFloat(frame.style.width)).toBeCloseTo((500 * 800) / 600, 6);
    expect(frame.style.height).toBe('500px');
    expect(image).toHaveClass('size-full');
    const full = screen.getByTestId('mark-rect-2');
    expect(full.parentElement).toBe(frame);
    expect(full.style).toMatchObject({ left: '0%', top: '0%', width: '100%', height: '100%' });

    resize(400, 900);
    expect(frame.style.width).toBe('400px');
    expect(frame.style.height).toBe('300px');
    expect(screen.getByTestId('mark-rect-2').style).toMatchObject({
      left: '0%',
      top: '0%',
      width: '100%',
      height: '100%',
    });
    expect(screen.getByTestId('mark-rect-1').style).toMatchObject({
      left: '25%',
      top: '50%',
      width: '50%',
      height: '25%',
    });
  });

  it('stacks smaller rects above a larger region that comes after them', async () => {
    // jsdom does not apply the dialog layer's pointer-events reset that browsers do.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderLightbox({
      ...group,
      marks: [
        { number: 1, rect: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 } },
        { number: 2, rect: { x: 0, y: 0, width: 1, height: 1 } },
        { number: 3, rect: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } },
      ],
    });
    resize(800, 600);
    const rects = [...screen.getByTestId('marked-image-frame').querySelectorAll('[data-testid]')];
    // Later siblings paint on top, so the smallest rect is last.
    expect(rects.map((rect) => rect.getAttribute('data-testid'))).toEqual([
      'mark-rect-2',
      'mark-rect-3',
      'mark-rect-1',
    ]);
    await user.hover(screen.getByTestId('mark-rect-1'));
    expect(screen.getByRole('listitem', { name: 'Mark 1' })).toHaveAttribute('data-active', 'true');
  });

  it('ignores the loaded size of a previous image when the source changes', () => {
    const view = renderLightbox();
    const image = within(screen.getByTestId('marked-image-frame')).getByRole('img');
    Object.defineProperties(image, {
      naturalWidth: { value: 1000, configurable: true },
      naturalHeight: { value: 1000, configurable: true },
    });
    fireEvent.load(image);
    view.rerender(
      <ImageLightbox
        image={{
          url: '/api/v2/reports/r1/files/file-2',
          filename: 'other.png',
          pageMarks: group,
          naturalSize: { width: 800, height: 400 },
        }}
        onClose={vi.fn()}
      />
    );
    resize(800, 800);
    const frame = screen.getByTestId('marked-image-frame');
    expect(frame.style.width).toBe('800px');
    expect(frame.style.height).toBe('400px');
  });

  it('uses the loaded image size instead of the stored one', () => {
    renderLightbox();
    const frame = screen.getByTestId('marked-image-frame');
    const image = within(frame).getByRole('img', { name: 'Full size screenshot' });
    Object.defineProperties(image, {
      naturalWidth: { value: 1000, configurable: true },
      naturalHeight: { value: 1000, configurable: true },
    });
    fireEvent.load(image);
    resize(600, 300);
    expect(frame.style.width).toBe('300px');
    expect(frame.style.height).toBe('300px');
  });

  it('links hover and keyboard focus between rows and rects', async () => {
    // jsdom does not apply the dialog layer's pointer-events reset that browsers do.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderLightbox();
    resize(800, 600);
    const [row1, row2] = within(screen.getByRole('list', { name: 'Marks' })).getAllByRole(
      'listitem'
    );
    const rect1 = screen.getByTestId('mark-rect-1');
    const rect2 = screen.getByTestId('mark-rect-2');

    await user.hover(row1);
    expect(rect1).toHaveAttribute('data-active', 'true');
    expect(row1).toHaveAttribute('data-active', 'true');
    await user.unhover(row1);
    expect(rect1).not.toHaveAttribute('data-active');

    await user.hover(rect2);
    expect(row2).toHaveAttribute('data-active', 'true');
    expect(row1).not.toHaveAttribute('data-active');
    await user.unhover(rect2);
    expect(row2).not.toHaveAttribute('data-active');

    act(() => row1.focus());
    expect(row1).toHaveFocus();
    expect(row1).toHaveAttribute('tabindex', '0');
    expect(rect1).toHaveAttribute('data-active', 'true');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Copy selector of mark 1' })).toHaveFocus();
    expect(rect1).toHaveAttribute('data-active', 'true');
    await user.tab();
    expect(row2).toHaveFocus();
    expect(rect2).toHaveAttribute('data-active', 'true');
    expect(rect1).not.toHaveAttribute('data-active');
  });

  it('keeps the focused mark highlighted when the pointer leaves a row', async () => {
    // jsdom does not apply the dialog layer's pointer-events reset that browsers do.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderLightbox();
    resize(800, 600);
    const [row1, row2] = within(screen.getByRole('list', { name: 'Marks' })).getAllByRole(
      'listitem'
    );
    const rect1 = screen.getByTestId('mark-rect-1');
    const rect2 = screen.getByTestId('mark-rect-2');

    act(() => row1.focus());
    await user.hover(row1);
    await user.unhover(row1);
    expect(row1).toHaveFocus();
    expect(rect1).toHaveAttribute('data-active', 'true');

    await user.hover(row2);
    expect(rect2).toHaveAttribute('data-active', 'true');
    expect(rect1).not.toHaveAttribute('data-active');
    await user.unhover(row2);
    expect(rect1).toHaveAttribute('data-active', 'true');
    expect(rect2).not.toHaveAttribute('data-active');

    await user.hover(rect2);
    expect(row2).toHaveAttribute('data-active', 'true');
    await user.unhover(rect2);
    expect(row1).toHaveAttribute('data-active', 'true');

    act(() => row1.blur());
    expect(rect1).not.toHaveAttribute('data-active');
  });

  it('clears the highlight of the pointer when the lightbox closes and opens again', async () => {
    // jsdom does not apply the dialog layer's pointer-events reset that browsers do.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { onClose, show } = renderReopenableLightbox();
    await user.hover(screen.getByTestId('mark-rect-1'));
    expect(rows()[0]).toHaveAttribute('data-active', 'true');

    // Escape closes the dialog without a mouse leave.
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    show(null);
    show('file-1');
    expectNoActiveMark();

    act(() => rows()[1].focus());
    expect(rows()[1]).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('mark-rect-2')).toHaveAttribute('data-active', 'true');
  });

  it('clears the highlight of keyboard focus when the lightbox closes and opens again', async () => {
    const user = userEvent.setup();
    const { onClose, show } = renderReopenableLightbox();
    act(() => rows()[0].focus());
    expect(screen.getByTestId('mark-rect-1')).toHaveAttribute('data-active', 'true');

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    show(null);
    show('file-1');
    expectNoActiveMark();

    act(() => rows()[1].focus());
    expect(rows()[1]).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('mark-rect-1')).not.toHaveAttribute('data-active');
  });

  it('clears the highlight when the lightbox shows another image and comes back', async () => {
    // jsdom does not apply the dialog layer's pointer-events reset that browsers do.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { show } = renderReopenableLightbox();
    await user.hover(rows()[0]);
    act(() => rows()[0].focus());
    expect(rows()[0]).toHaveAttribute('data-active', 'true');

    show('file-2');
    expectNoActiveMark();
    show('file-1');
    expectNoActiveMark();

    act(() => rows()[1].focus());
    expect(rows()[1]).toHaveAttribute('data-active', 'true');
    expect(rows()[0]).not.toHaveAttribute('data-active');
  });

  it('keeps the hovered mark highlighted when the focused row loses focus', async () => {
    // jsdom does not apply the dialog layer's pointer-events reset that browsers do.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderLightbox();
    const [row1, row2] = rows();
    act(() => row1.focus());
    await user.hover(row2);
    expect(row2).toHaveAttribute('data-active', 'true');

    act(() => row1.blur());
    expect(row2).toHaveAttribute('data-active', 'true');
    expect(row1).not.toHaveAttribute('data-active');

    await user.unhover(row2);
    expectNoActiveMark();
  });

  it('copies the selector and confirms it', async () => {
    const user = userEvent.setup();
    renderLightbox();
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await user.click(screen.getByRole('button', { name: 'Copy selector of mark 1' }));
    expect(copy).toHaveBeenCalledExactlyOnceWith('button.buy-now');
    expect(toast.success).toHaveBeenCalledWith('Selector copied');
    expect(screen.getByRole('button', { name: 'Copied selector of mark 1' })).toHaveTextContent(
      'Copied'
    );
  });

  it('reports a clipboard failure', async () => {
    const user = userEvent.setup();
    renderLightbox();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
    await user.click(screen.getByRole('button', { name: 'Copy selector of mark 1' }));
    expect(toast.error).toHaveBeenCalledWith('Failed to copy to clipboard');
    expect(toast.success).not.toHaveBeenCalled();
  });
});
