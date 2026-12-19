import { describe, expect, it } from 'bun:test';
import { reportAnnotationsSchema } from '../src/utils/report-annotations-schema';
import { pageMarkGroup } from './fixtures/page-marks';

const group = pageMarkGroup();
const mark = group.marks[0]!;
const element = mark.element!;
const testAttribute = element.testAttribute!;
const canvas = { filename: 'capture.png', objects: [] };
const wrapGroup = (overrides: object) => ({ pageMarks: [{ ...group, ...overrides }] });
const wrapPage = (overrides: object) => wrapGroup({ page: { ...group.page, ...overrides } });
const wrapMark = (overrides: object) => wrapGroup({ marks: [{ ...mark, ...overrides }] });
const wrapRect = (rect: object) => wrapMark({ rect });
const wrapElement = (overrides: object) => wrapMark({ element: { ...element, ...overrides } });
const wrapTestAttribute = (overrides: object) =>
  wrapElement({ testAttribute: { ...testAttribute, ...overrides } });
const wrapCanvas = (overrides: object) => ({ canvasAnnotations: [{ ...canvas, ...overrides }] });
const parse = (overrides: object) =>
  reportAnnotationsSchema.safeParse({ version: 1, ...overrides });

const marks = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ ...mark, number: index + 1 }));
const groups = (count: number, marksPerGroup = 1) =>
  Array.from({ length: count }, (_, index) => ({
    ...group,
    filename: `capture-${index}.png`,
    marks: marks(marksPerGroup),
  }));
const canvasEntries = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ ...canvas, filename: `canvas-${index}.png` }));

describe('reportAnnotationsSchema', () => {
  it.each([
    ['marks per pass', wrapGroup({ marks: marks(25) }), wrapGroup({ marks: marks(26) })],
    [
      'total marks',
      { pageMarks: groups(4, 25) },
      { pageMarks: [...groups(4, 25), pageMarkGroup('extra.png')] },
    ],
    ['page mark groups', { pageMarks: groups(100) }, { pageMarks: groups(101) }],
    ['marks per pass minimum', wrapGroup({ marks: marks(1) }), wrapGroup({ marks: [] })],
    ['mark number maximum', wrapMark({ number: 25 }), wrapMark({ number: 26 })],
    ['mark number minimum', wrapMark({ number: 1 }), wrapMark({ number: 0 })],
    ['integer mark number', wrapMark({ number: 1 }), wrapMark({ number: 1.5 })],
    ['note length', wrapMark({ note: 'a'.repeat(500) }), wrapMark({ note: 'a'.repeat(501) })],
    [
      'selector length',
      wrapElement({ selector: 'a'.repeat(500) }),
      wrapElement({ selector: 'a'.repeat(501) }),
    ],
    [
      'shadow host selectors',
      wrapElement({ shadowHostSelectors: Array(5).fill('a') }),
      wrapElement({ shadowHostSelectors: Array(6).fill('a') }),
    ],
    [
      'shadow host selector length',
      wrapElement({ shadowHostSelectors: ['a'.repeat(300)] }),
      wrapElement({ shadowHostSelectors: ['a'.repeat(301)] }),
    ],
    ['text length', wrapElement({ text: 'a'.repeat(200) }), wrapElement({ text: 'a'.repeat(201) })],
    [
      'test attribute name length',
      wrapTestAttribute({ name: `data-${'a'.repeat(59)}` }),
      wrapTestAttribute({ name: `data-${'a'.repeat(60)}` }),
    ],
    [
      'test attribute name pattern',
      wrapTestAttribute({ name: 'data-a0_.-' }),
      wrapTestAttribute({ name: 'aria-label' }),
    ],
    [
      'test attribute value length',
      wrapTestAttribute({ value: 'a'.repeat(120) }),
      wrapTestAttribute({ value: 'a'.repeat(121) }),
    ],
    ['URL length', wrapPage({ url: 'a'.repeat(2048) }), wrapPage({ url: 'a'.repeat(2049) })],
    ['tag maximum', wrapElement({ tag: 'a'.repeat(64) }), wrapElement({ tag: 'a'.repeat(65) })],
    ['tag minimum', wrapElement({ tag: 'a' }), wrapElement({ tag: '' })],
    [
      'filename maximum',
      wrapGroup({ filename: 'a'.repeat(255) }),
      wrapGroup({ filename: 'a'.repeat(256) }),
    ],
    ['filename minimum', wrapGroup({ filename: 'a' }), wrapGroup({ filename: '' })],
    [
      'canvas filename maximum',
      wrapCanvas({ filename: 'a'.repeat(255) }),
      wrapCanvas({ filename: 'a'.repeat(256) }),
    ],
    ['canvas filename minimum', wrapCanvas({ filename: 'a' }), wrapCanvas({ filename: '' })],
    [
      'canvas entries',
      { canvasAnnotations: canvasEntries(100) },
      { canvasAnnotations: canvasEntries(101) },
    ],
    [
      'canvas objects',
      wrapCanvas({ objects: Array(500).fill(null) }),
      wrapCanvas({ objects: Array(501).fill(null) }),
    ],
    [
      'device pixel ratio maximum',
      wrapPage({ devicePixelRatio: 16 }),
      wrapPage({ devicePixelRatio: 17 }),
    ],
    [
      'positive device pixel ratio',
      wrapPage({ devicePixelRatio: 0.01 }),
      wrapPage({ devicePixelRatio: 0 }),
    ],
  ] as const)('enforces %s', (_description, accepted, rejected) => {
    expect(parse(accepted).success).toBe(true);
    expect(parse(rejected).success).toBe(false);
  });

  it.each(['scrollX', 'scrollY'])('bounds %s in both directions', (field) => {
    for (const bound of [-10_000_000, 10_000_000]) {
      expect(parse(wrapPage({ [field]: bound })).success).toBe(true);
      expect(parse(wrapPage({ [field]: bound + Math.sign(bound) })).success).toBe(false);
    }
    expect(parse(wrapPage({ [field]: Infinity })).success).toBe(false);
  });

  it.each(['viewportWidth', 'viewportHeight'])(
    'bounds %s and requires it to be positive',
    (field) => {
      expect(parse(wrapPage({ [field]: 65_535 })).success).toBe(true);
      expect(parse(wrapPage({ [field]: 65_536 })).success).toBe(false);
      expect(parse(wrapPage({ [field]: 1 })).success).toBe(true);
      expect(parse(wrapPage({ [field]: 0 })).success).toBe(false);
    }
  );

  it.each(['x', 'y', 'width', 'height'])('normalizes %s to the inclusive range 0 to 1', (field) => {
    const zero = { x: 0, y: 0, width: 0, height: 0 };
    expect(parse(wrapRect(zero)).success).toBe(true);
    expect(parse(wrapRect({ ...zero, [field]: 1 })).success).toBe(true);
    expect(parse(wrapRect({ ...zero, [field]: -0.01 })).success).toBe(false);
    expect(parse(wrapRect({ ...zero, [field]: 1.01 })).success).toBe(false);
  });

  it('allows the rectangle edge tolerance on both axes', () => {
    const rect = { x: 1, y: 1, width: 1e-6, height: 1e-6 };
    expect(parse(wrapRect(rect)).success).toBe(true);
    expect(parse(wrapRect({ ...rect, width: 1.01e-6 })).success).toBe(false);
    expect(parse(wrapRect({ ...rect, height: 1.01e-6 })).success).toBe(false);
  });

  it('caps the serialized annotations at 512 KiB, measured in UTF-8 bytes', () => {
    const withText = (text: string) => wrapCanvas({ objects: [{ text }] });
    const overhead = Buffer.byteLength(JSON.stringify({ version: 1, ...withText('') }));
    const remaining = 512 * 1024 - overhead;
    const exact = 'é'.repeat(Math.floor(remaining / 2)) + 'a'.repeat(remaining % 2);
    expect(parse(withText(exact)).success).toBe(true);
    expect(parse(withText(exact + 'a')).success).toBe(false);
  });

  it('rejects canvas data that cannot be serialized', () => {
    expect(parse(wrapCanvas({ objects: [1n] })).success).toBe(false);
  });

  it('rejects duplicate mark numbers and filenames and allows filename-free canvas entries', () => {
    expect(parse(wrapGroup({ marks: [mark, mark] })).success).toBe(false);
    expect(parse({ pageMarks: [group, group] }).success).toBe(false);
    expect(parse({ canvasAnnotations: [canvas, canvas] }).success).toBe(false);
    expect(parse({ canvasAnnotations: [{ objects: [] }, { objects: [] }] }).success).toBe(true);
  });

  it.each([
    { extra: true },
    wrapGroup({ extra: true }),
    wrapPage({ extra: true }),
    wrapMark({ extra: true }),
    wrapRect({ ...mark.rect, extra: true }),
    wrapElement({ extra: true }),
    wrapTestAttribute({ extra: true }),
    wrapCanvas({ extra: true }),
    wrapGroup({ fileId: 'provided-by-client' }),
    wrapCanvas({ fileId: 'provided-by-client' }),
    { version: 2 },
  ])('rejects unknown keys and unsupported versions %#', (input) => {
    expect(parse(input).success).toBe(false);
  });
});

it('accepts a numbered note without automatic page context', () => {
  const { number, rect, note } = group.marks[0]!;
  expect(
    parse({ pageMarks: [{ filename: group.filename, marks: [{ number, rect, note }] }] }).success
  ).toBe(true);
});
