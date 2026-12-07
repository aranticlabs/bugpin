import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { PAGE_MARK_LIMITS } from '@shared/page-marks';
import {
  liveAnnotationSession,
  type PersistedLiveAnnotationPass,
} from '../../src/storage/live-annotation-session';
import { installDom } from '../helpers/dom';

let restoreDom: (() => void) | null = null;

const pass: PersistedLiveAnnotationPass = {
  url: 'https://example.com/checkout?order=42',
  scrollX: 0,
  scrollY: 320,
  mode: 'interact',
  touchTool: 'box',
  marks: [
    {
      rect: { left: 10, top: 20, width: 100, height: 40 },
      note: 'Wrong total',
      element: { selector: '[data-testid="total"]', tag: 'span', text: '$12' },
    },
    { rect: { left: 200, top: 300, width: 50, height: 50 } },
  ],
};

beforeEach(() => {
  restoreDom = installDom();
});

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

describe('liveAnnotationSession', () => {
  it('keeps one pass per API key in sessionStorage', () => {
    liveAnnotationSession.save('proj_a', pass);

    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).not.toBeNull();
    expect(liveAnnotationSession.load('proj_a')).toEqual(pass);
    expect(liveAnnotationSession.load('proj_b')).toBeNull();

    liveAnnotationSession.clear('proj_a');
    expect(liveAnnotationSession.load('proj_a')).toBeNull();
  });

  it('never stores element references', () => {
    const target = document.createElement('span');
    liveAnnotationSession.save('proj_a', {
      ...pass,
      marks: [{ ...pass.marks[0], target } as PersistedLiveAnnotationPass['marks'][number]],
    });

    const raw = window.sessionStorage.getItem('bugpin-live-annotation-proj_a') ?? '';
    expect(raw).not.toContain('target');
  });

  it('ignores and clears an entry it cannot read', () => {
    window.sessionStorage.setItem('bugpin-live-annotation-proj_a', '{not json');
    expect(liveAnnotationSession.load('proj_a')).toBeNull();
    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).toBeNull();

    window.sessionStorage.setItem(
      'bugpin-live-annotation-proj_a',
      JSON.stringify({ ...pass, marks: [{ rect: { left: 'x' } }] })
    );
    expect(liveAnnotationSession.load('proj_a')).toBeNull();
    expect(window.sessionStorage.getItem('bugpin-live-annotation-proj_a')).toBeNull();
  });

  it('applies the pass limits to a stored entry', () => {
    const marks = Array.from({ length: PAGE_MARK_LIMITS.maxMarksPerPass + 3 }, () => ({
      rect: { left: 0, top: 0, width: 1, height: 1 },
      note: 'n'.repeat(PAGE_MARK_LIMITS.maxNoteLength + 20),
    }));
    window.sessionStorage.setItem(
      'bugpin-live-annotation-proj_a',
      JSON.stringify({ ...pass, marks })
    );

    const loaded = liveAnnotationSession.load('proj_a');
    expect(loaded?.marks).toHaveLength(PAGE_MARK_LIMITS.maxMarksPerPass);
    expect(loaded?.marks[0].note).toHaveLength(PAGE_MARK_LIMITS.maxNoteLength);
  });
});
