import { expect, it } from 'bun:test';
import { captureHistoryEntry, readHistoryEntry } from '../../src/annotate/history';

it('keeps redaction PNGs out of repeated JSON and restores each snapshot independently', () => {
  const first = { data: { type: 'pixelate' }, src: 'data:image/png;base64,first' };
  const second = { data: { type: 'pixelate' }, src: 'data:image/png;base64,second' };
  const image = { src: 'data:image/png;base64,other' };
  const before = { objects: [first, image, second], version: '7' };
  const after = { objects: [second, { ...first, src: 'data:image/png;base64,moved' }] };
  const original = JSON.stringify(before);
  const entry = captureHistoryEntry({ ...before, backgroundImage: { src: 'screenshot' } });
  const moved = captureHistoryEntry(after);

  expect(entry.json).not.toContain('screenshot');
  expect(entry.json).not.toContain(first.src);
  expect(entry.json).not.toContain(second.src);
  expect(entry.json).toContain(image.src);
  expect(JSON.stringify(readHistoryEntry(entry))).toBe(original);
  expect(readHistoryEntry(moved)).toEqual(after);

  // Loading an entry can mutate the objects. A later undo must still get a fresh copy.
  readHistoryEntry(entry).objects?.shift();
  expect(JSON.stringify(readHistoryEntry(entry))).toBe(original);
});
