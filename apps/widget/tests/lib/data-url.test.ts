import { describe, expect, it, spyOn } from 'bun:test';
import { dataUrlToBlob } from '../../src/lib/data-url';

describe('dataUrlToBlob', () => {
  it('decodes binary bytes directly without an intermediate atob string', async () => {
    const atobSpy = spyOn(globalThis, 'atob');
    try {
      const blob = dataUrlToBlob('data:image/webp;base64,AID/');
      expect(atobSpy).not.toHaveBeenCalled();
      expect(blob.type).toBe('image/webp');
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0, 128, 255]));
    } finally {
      atobSpy.mockRestore();
    }
  });

  it('preserves bytes and MIME defaults in browsers without fromBase64', async () => {
    const original = Uint8Array.fromBase64;
    try {
      Object.defineProperty(Uint8Array, 'fromBase64', { value: undefined });
      const blob = dataUrlToBlob('data:;base64,AID/');
      expect(blob.type).toBe('');
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0, 128, 255]));
      expect(dataUrlToBlob('data:,YQ==').type).toBe('image/png');
    } finally {
      Uint8Array.fromBase64 = original;
    }
  });

  it('keeps atob behavior when the native decoder rejects input', async () => {
    const decoder = spyOn(Uint8Array, 'fromBase64').mockImplementation(() => {
      throw new SyntaxError();
    });
    try {
      expect(await dataUrlToBlob('data:text/plain;base64,Y Q').text()).toBe('a');
      expect(() => dataUrlToBlob('data:image/png;base64,AA!A')).toThrow(
        expect.objectContaining({ name: 'InvalidCharacterError' })
      );
    } finally {
      decoder.mockRestore();
    }
  });
});
