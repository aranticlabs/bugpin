import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installDom } from '../helpers/dom';
import { prepareClone, type CloneRecorders } from '../../src/capture/clone-preparation';

let restoreDom: () => void;

beforeEach(() => {
  restoreDom = installDom();
});

afterEach(() => restoreDom());

/** Recorders that log when the clone reaches them, and fail where `failing` says. */
function recordersLogging(calls: string[], failing: string[] = []): CloneRecorders {
  const step = (name: string) => () => {
    calls.push(name);
    if (failing.includes(name)) throw new Error(name);
  };
  const observe = (include: (node: HTMLElement) => boolean) => include;
  return {
    customProperties: { observe, apply: step('custom properties') },
    positions: {
      observe,
      match: () => {
        step('pair scroll positions')();
        return step('scroll');
      },
    },
    scrollbars: { observe, apply: step('scrollbars') },
    frames: { observe, apply: step('frames') },
  };
}

function prepare(recorders: CloneRecorders): HTMLElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const cloneRoot = document.createElement('html');
  prepareClone(document.documentElement, recorders, svg, cloneRoot);
  return cloneRoot;
}

describe('prepareClone', () => {
  it('rebuilds frames only after the scroll positions and scrollbars are paired', () => {
    const calls: string[] = [];

    prepare(recordersLogging(calls));

    expect(calls).toEqual([
      'custom properties',
      'pair scroll positions',
      'scrollbars',
      'frames',
      'scroll',
    ]);
  });

  it('continues with the other preparations when one fails', () => {
    const calls: string[] = [];

    prepare(recordersLogging(calls, ['custom properties', 'pair scroll positions', 'frames']));

    expect(calls).toEqual(['custom properties', 'pair scroll positions', 'scrollbars', 'frames']);
  });

  it('prepares without scroll positions', () => {
    const calls: string[] = [];

    prepare({ ...recordersLogging(calls), positions: null });

    expect(calls).toEqual(['custom properties', 'scrollbars', 'frames']);
  });
});
