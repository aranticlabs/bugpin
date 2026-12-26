function decodeBase64(payload: string): Uint8Array<ArrayBuffer> {
  if (typeof Uint8Array.fromBase64 === 'function') {
    try {
      return Uint8Array.fromBase64(payload);
    } catch {
      // Let atob handle noncanonical input and preserve its errors for malformed data.
    }
  }

  const binaryString = atob(payload);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decodes a base64 data URL to a Blob, preserving matched MIME types, including
 * an empty type. PNG is used only when the header has no MIME match.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const bytes = decodeBase64(parts[1]);

  return new Blob([bytes], { type: mime });
}

const PNG_PREFIX = 'data:image/png;base64,';

/** Counts bytes in a canvas PNG without decoding the image just to check the size limit. */
export function canvasPngSize(dataUrl: string): number {
  const length = dataUrl.length - PNG_PREFIX.length;
  if (dataUrl.startsWith(PNG_PREFIX) && length > 0 && length % 4 === 0) {
    // Canonical base64 has four zero bits before == or two before =.
    const tail = dataUrl.slice(-4);
    const padding = /[AQgw]==$/.test(tail) ? 2 : /[AEIMQUYcgkosw048]=$/.test(tail) ? 1 : 0;
    const payload = dataUrl.slice(PNG_PREFIX.length, dataUrl.length - padding);
    // Chromium scans \w much faster than explicit ranges. Exclude its extra underscore.
    if (!/[^\w+/]/.test(payload) && !payload.includes('_')) return (length / 4) * 3 - padding;
  }
  // Preserve the decoder's handling of other headers, whitespace and malformed input.
  return dataUrlToBlob(dataUrl).size;
}

/** Returns the extension for a supported image data URL, falling back to PNG. */
export function getExtensionFromDataUrl(dataUrl: string): string {
  if (dataUrl.startsWith('data:image/webp')) {
    return 'webp';
  } else if (dataUrl.startsWith('data:image/jpeg')) {
    return 'jpg';
  } else if (dataUrl.startsWith('data:image/gif')) {
    return 'gif';
  }
  return 'png';
}
