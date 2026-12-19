import { describe, expect, it } from 'bun:test';
import {
  storedPageMarkGroups,
  type ReportAnnotations,
  type StoredPageMarkGroup,
} from '../src/page-marks';

const group: StoredPageMarkGroup = {
  fileId: 'file-1',
  filename: 'shot.png',
  page: {
    url: 'https://shop.example/',
    scrollX: 0,
    scrollY: 0,
    viewportWidth: 100,
    viewportHeight: 100,
    devicePixelRatio: 1,
  },
  marks: [{ number: 1, rect: { x: 0, y: 0, width: 1, height: 1 } }],
};

describe('storedPageMarkGroups', () => {
  it('returns the version 1 passes that have marks', () => {
    expect(
      storedPageMarkGroups({ version: 1, pageMarks: [group, { ...group, fileId: 'x', marks: [] }] })
    ).toEqual([group]);
  });

  it.each([
    ['missing annotations', undefined],
    ['null annotations', null],
    ['an unversioned value', { pageMarks: [group] }],
    ['another version', { version: 2, pageMarks: [group] }],
    ['a non-array pageMarks', { version: 1, pageMarks: { 0: group } }],
    ['groups without mark arrays', { version: 1, pageMarks: [{ ...group, marks: 'x' }, null] }],
    ['groups without a page', { version: 1, pageMarks: [{ ...group, page: null }] }],
  ])('returns no passes for %s', (_name, annotations) => {
    expect(storedPageMarkGroups(annotations as unknown as ReportAnnotations)).toEqual([]);
  });
});
