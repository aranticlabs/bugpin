import { describe, it, expect } from 'bun:test';
import { canvasPngSize, dataUrlToBlob, getExtensionFromDataUrl } from '../../src/lib/data-url';

function countBlobCreations(run: () => void): number {
  const original = globalThis.Blob;
  let count = 0;
  globalThis.Blob = new Proxy(original, {
    construct(target, args, newTarget) {
      count++;
      return Reflect.construct(target, args, newTarget);
    },
  });
  try {
    run();
    return count;
  } finally {
    globalThis.Blob = original;
  }
}

describe('screenshot helpers', () => {
  it('counts canvas PNG bytes for all padding lengths without creating Blobs', () => {
    const count = countBlobCreations(() => {
      for (let length = 1; length <= 256; length++) {
        const payload = btoa(String.fromCharCode(length - 1).repeat(length));
        expect(canvasPngSize('data:image/png;base64,' + payload)).toBe(length);
      }
    });
    expect(count).toBe(0);
  });

  it('uses Blob sizes for noncanonical payloads and other headers', () => {
    const urls = [
      'data:image/png;base64,YQ',
      'data:image/png;base64,Y Q= =  ',
      'data:image/png;base64,YQ==,abc',
      'data:image/png;base64,YR==',
      'data:image/png;base64,',
      'data:image/jpeg;base64,YQ==',
      'data:;base64,YQ==',
      'data:,',
    ];
    const sizes = urls.map((url) => dataUrlToBlob(url).size);
    const count = countBlobCreations(() => {
      expect(urls.map(canvasPngSize)).toEqual(sizes);
    });
    expect(count).toBe(urls.length);
  });

  it('still rejects invalid base64, including within a complete group', () => {
    for (const payload of ['A', 'AA!A', 'A=AA', 'A===', 'AA==AAAA', 'AAAA____']) {
      expect(() => canvasPngSize('data:image/png;base64,' + payload)).toThrow();
    }
  });

  it('converts data URL to Blob with mime type', async () => {
    const data = 'data:text/plain;base64,SGVsbG8=';
    const blob = dataUrlToBlob(data);
    expect(blob.type).toContain('text/plain');
    const text = await blob.text();
    expect(text).toBe('Hello');
  });

  it('detects extension from data URL', () => {
    expect(getExtensionFromDataUrl('data:image/webp;base64,AA==')).toBe('webp');
    expect(getExtensionFromDataUrl('data:image/jpeg;base64,AA==')).toBe('jpg');
    expect(getExtensionFromDataUrl('data:image/gif;base64,AA==')).toBe('gif');
    expect(getExtensionFromDataUrl('data:image/png;base64,AA==')).toBe('png');
  });
});
