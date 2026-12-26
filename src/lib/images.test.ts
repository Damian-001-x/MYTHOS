import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  imageDimensions,
  imageMimeFromHeader,
  inspectLargeImage,
  MAX_IMAGE_INPUT_BYTES,
  optimizeCoverImage,
} from './images';

afterEach(() => vi.unstubAllGlobals());

function png(width: number, height: number) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set(new TextEncoder().encode('IHDR'), 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function webp(chunk: string, payload: number[]) {
  const bytes = new Uint8Array(20 + payload.length);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  bytes.set(new TextEncoder().encode('WEBP'), 8);
  bytes.set(new TextEncoder().encode(chunk), 12);
  new DataView(bytes.buffer).setUint32(16, payload.length, true);
  bytes.set(payload, 20);
  return bytes;
}

describe('image header detection', () => {
  it('recognizes supported formats and rejects truncated or unrelated bytes', () => {
    expect(imageMimeFromHeader(png(1, 1))).toBe('image/png');
    expect(imageMimeFromHeader(Uint8Array.from([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(imageMimeFromHeader(new TextEncoder().encode('GIF87a'))).toBe('image/gif');
    expect(imageMimeFromHeader(new TextEncoder().encode('GIF89a'))).toBe('image/gif');
    expect(imageMimeFromHeader(new TextEncoder().encode('RIFF0000WEBP'))).toBe('image/webp');
    expect(imageMimeFromHeader(new TextEncoder().encode('RIFF0000WAVE'))).toBeNull();
    expect(imageMimeFromHeader(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(imageMimeFromHeader(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });

  it('reads dimensions for PNG, GIF, and JPEG before decoding', () => {
    expect(imageDimensions(png(6000, 4000), 'image/png')).toEqual({ width: 6000, height: 4000 });
    const gif = new Uint8Array(10);
    gif.set(new TextEncoder().encode('GIF89a'));
    new DataView(gif.buffer).setUint16(6, 320, true);
    new DataView(gif.buffer).setUint16(8, 240, true);
    expect(imageDimensions(gif, 'image/gif')).toEqual({ width: 320, height: 240 });
    const jpeg = Uint8Array.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x0f, 0xa0, 0x17, 0x70,
      0x01,
    ]);
    expect(imageDimensions(jpeg, 'image/jpeg')).toEqual({ width: 6000, height: 4000 });
    expect(imageDimensions(jpeg.slice(0, -1), 'image/jpeg')).toBeNull();
    expect(imageDimensions(png(1, 1), 'image/jpeg')).toBeNull();
  });

  it('reads extended, lossless, and lossy WebP dimensions', () => {
    const extended = webp('VP8X', [0, 0, 0, 0, 0x7f, 0x02, 0, 0xdf, 0x01, 0]);
    expect(imageDimensions(extended, 'image/webp')).toEqual({ width: 640, height: 480 });
    const packed = (640 - 1) | ((480 - 1) << 14);
    const lossless = webp('VP8L', [
      0x2f,
      packed & 255,
      (packed >>> 8) & 255,
      (packed >>> 16) & 255,
      packed >>> 24,
    ]);
    expect(imageDimensions(lossless, 'image/webp')).toEqual({ width: 640, height: 480 });
    const lossy = webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01]);
    expect(imageDimensions(lossy, 'image/webp')).toEqual({ width: 640, height: 480 });
    expect(imageDimensions(extended.slice(0, -1), 'image/webp')).toBeNull();
  });

  it('rejects excessive file or pixel dimensions before attempting an image decode', async () => {
    const arrayBuffer = vi.fn();
    await expect(
      inspectLargeImage({ size: MAX_IMAGE_INPUT_BYTES + 1, arrayBuffer } as unknown as File, 'image/png'),
    ).rejects.toThrow('10 MB or less');
    expect(arrayBuffer).not.toHaveBeenCalled();
    await expect(inspectLargeImage(new File([png(10000, 7000)], 'huge.png'), 'image/png')).rejects.toThrow(
      '64 megapixels',
    );
    await expect(inspectLargeImage(new File([png(30001, 1)], 'wide.png'), 'image/png')).rejects.toThrow(
      '30,000 pixels per side',
    );
    await expect(inspectLargeImage(new File([png(0, 1)], 'invalid.png'), 'image/png')).rejects.toThrow(
      'Could not read the image dimensions',
    );
  });
});

describe('local cover optimization', () => {
  it('reduces dimensions again when the browser falls back to lossless PNG', async () => {
    const bitmap = { width: 2048, height: 1024, close: vi.fn() };
    const decode = vi.fn().mockResolvedValue(bitmap);
    const context = { drawImage: vi.fn(), imageSmoothingQuality: 'low' };
    const encodedWidths: number[] = [];
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toBlob(callback: (blob: Blob) => void) {
        encodedWidths.push(this.width);
        const size = encodedWidths.length === 1 ? 1_500_000 : 900_000;
        callback(new Blob([new Uint8Array(size)], { type: 'image/png' }));
      },
    };
    class MockReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,AAAA`;
        this.onload?.();
      }
    }
    vi.stubGlobal('createImageBitmap', decode);
    vi.stubGlobal('document', { createElement: () => canvas });
    vi.stubGlobal('FileReader', MockReader);
    const result = await optimizeCoverImage(new File(['image'], 'cover.png', { type: 'image/png' }), {
      width: 2048,
      height: 1024,
    });
    expect(result).toMatchObject({ dataUrl: 'data:image/png;base64,AAAA', size: 900_000, type: 'image/png' });
    expect(encodedWidths).toHaveLength(2);
    expect(encodedWidths[1]).toBeLessThan(encodedWidths[0]);
    expect(result.width).toBe(encodedWidths[1]);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('fails clearly when the browser cannot decode large images', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    await expect(
      optimizeCoverImage(new File(['image'], 'cover.png'), { width: 100, height: 100 }),
    ).rejects.toThrow('cannot optimize large images');
  });
});
