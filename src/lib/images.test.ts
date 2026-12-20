import { describe, expect, it } from 'vitest';
import { imageMimeFromHeader } from './images';

describe('image header detection', () => {
  it('recognizes supported formats and rejects truncated or unrelated bytes', () => {
    expect(imageMimeFromHeader(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'image/png',
    );
    expect(imageMimeFromHeader(Uint8Array.from([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(imageMimeFromHeader(new TextEncoder().encode('GIF87a'))).toBe('image/gif');
    expect(imageMimeFromHeader(new TextEncoder().encode('GIF89a'))).toBe('image/gif');
    expect(imageMimeFromHeader(new TextEncoder().encode('RIFF0000WEBP'))).toBe('image/webp');
    expect(imageMimeFromHeader(new TextEncoder().encode('RIFF0000WAVE'))).toBeNull();
    expect(imageMimeFromHeader(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(imageMimeFromHeader(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });
});
