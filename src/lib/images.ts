export const MAX_IMAGE_INPUT_BYTES = 10_000_000;
export const MAX_STORED_IMAGE_BYTES = 1_000_000;
export const MAX_IMAGE_PIXELS = 64_000_000;
export const MAX_IMAGE_EDGE = 30_000;
const MAX_OPTIMIZED_EDGE = 2048;
const MAX_DECODE_PIXELS = 16_000_000;

type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
export type ImageDimensions = { width: number; height: number };

/** Basic client-side signature checks. These are not malware scanning or image decoding. */
export function imageMimeFromHeader(bytes: Uint8Array): ImageMime | null {
  const starts = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || starts(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))
    return 'image/gif';
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  return null;
}

/** Inspect encoded dimensions before asking the browser to decode a large image. */
export function imageDimensions(bytes: Uint8Array, mime: ImageMime): ImageDimensions | null {
  if (imageMimeFromHeader(bytes) !== mime) return null;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fourCC = (offset: number, value: string) =>
    [...value].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
  if (mime === 'image/png') {
    if (bytes.length < 24 || data.getUint32(8) !== 13 || !fourCC(12, 'IHDR')) return null;
    return { width: data.getUint32(16), height: data.getUint32(20) };
  }
  if (mime === 'image/gif') {
    if (bytes.length < 10) return null;
    return { width: data.getUint16(6, true), height: data.getUint16(8, true) };
  }
  if (mime === 'image/jpeg') {
    let offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) return null;
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) return null;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) return null;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) return null;
      const length = data.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) return null;
      const isFrame =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isFrame) {
        if (length < 8) return null;
        return { width: data.getUint16(offset + 5), height: data.getUint16(offset + 3) };
      }
      offset += length;
    }
    return null;
  }
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = data.getUint32(offset + 4, true);
    const start = offset + 8;
    if (size > bytes.length - start) return null;
    if (fourCC(offset, 'VP8X') && size >= 10) {
      const width = bytes[start + 4] | (bytes[start + 5] << 8) | (bytes[start + 6] << 16);
      const height = bytes[start + 7] | (bytes[start + 8] << 8) | (bytes[start + 9] << 16);
      return { width: width + 1, height: height + 1 };
    }
    if (fourCC(offset, 'VP8L') && size >= 5 && bytes[start] === 0x2f) {
      const packed = data.getUint32(start + 1, true);
      return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
    }
    if (
      fourCC(offset, 'VP8 ') &&
      size >= 10 &&
      bytes[start + 3] === 0x9d &&
      bytes[start + 4] === 0x01 &&
      bytes[start + 5] === 0x2a
    ) {
      return {
        width: data.getUint16(start + 6, true) & 0x3fff,
        height: data.getUint16(start + 8, true) & 0x3fff,
      };
    }
    offset = start + size + (size % 2);
  }
  return null;
}

export async function inspectLargeImage(file: File, mime: ImageMime): Promise<ImageDimensions> {
  if (file.size > MAX_IMAGE_INPUT_BYTES) throw new Error('Choose an image of 10 MB or less.');
  const dimensions = imageDimensions(new Uint8Array(await file.arrayBuffer()), mime);
  if (!dimensions || !dimensions.width || !dimensions.height) {
    throw new Error('Could not read the image dimensions. Choose a valid PNG, JPEG, WebP, or GIF.');
  }
  if (
    dimensions.width > MAX_IMAGE_EDGE ||
    dimensions.height > MAX_IMAGE_EDGE ||
    dimensions.width * dimensions.height > MAX_IMAGE_PIXELS
  ) {
    throw new Error(
      'This image is too large in dimensions to optimize safely (maximum 64 megapixels and 30,000 pixels per side).',
    );
  }
  return dimensions;
}

export function readImageDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read the image.'));
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.readAsDataURL(blob);
  });
}

/** Re-encode on this device only. Original files, archive limits and schema stay unchanged. */
export async function optimizeCoverImage(
  file: File,
  dimensions: ImageDimensions,
): Promise<{ dataUrl: string; size: number; width: number; height: number; type: string }> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error(
      'This browser cannot optimize large images. Resize the image first or use a newer browser.',
    );
  }
  const longest = Math.max(dimensions.width, dimensions.height);
  const ratio = longest / Math.min(dimensions.width, dimensions.height);
  // Supplying only one resize dimension preserves aspect ratio even if the
  // browser applies EXIF rotation differently. Bound memory in either case.
  const resize = Math.max(
    1,
    Math.floor(Math.min(longest, MAX_OPTIMIZED_EDGE, Math.sqrt(MAX_DECODE_PIXELS / ratio))),
  );
  const options: ImageBitmapOptions = {
    ...(dimensions.width >= dimensions.height ? { resizeWidth: resize } : { resizeHeight: resize }),
    resizeQuality: 'high',
  };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, options);
  } catch {
    throw new Error('The image could not be decoded. Choose another image or resize it first.');
  }
  const canvas = document.createElement('canvas');
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_DECODE_PIXELS) {
      throw new Error('This browser could not optimize the image safely. Resize it first.');
    }
    const scale = Math.min(1, MAX_OPTIMIZED_EDGE / Math.max(bitmap.width, bitmap.height));
    let width = Math.max(1, Math.round(bitmap.width * scale));
    let height = Math.max(1, Math.round(bitmap.height * scale));
    for (let attempt = 0; attempt < 8; attempt += 1) {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser cannot optimize the image. Resize it first.');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, width, height);
      let lastBlob: Blob | null = null;
      for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5]) {
        const blob: Blob | null = await new Promise((resolve) =>
          canvas.toBlob(resolve, 'image/webp', quality),
        );
        if (!blob || !['image/webp', 'image/png'].includes(blob.type)) {
          throw new Error('This browser could not encode the image. Resize it first.');
        }
        lastBlob = blob;
        if (blob.size <= MAX_STORED_IMAGE_BYTES) {
          return { dataUrl: await readImageDataUrl(blob), size: blob.size, width, height, type: blob.type };
        }
        // Browsers without a WebP encoder fall back to lossless PNG; quality
        // does not affect PNG, so reduce dimensions instead of repeating it.
        if (blob.type === 'image/png') break;
      }
      if (!lastBlob) break;
      const factor = Math.max(0.4, Math.min(0.8, Math.sqrt(MAX_STORED_IMAGE_BYTES / lastBlob.size) * 0.92));
      width = Math.max(1, Math.floor(width * factor));
      height = Math.max(1, Math.floor(height * factor));
    }
    throw new Error('Could not reduce this image to 1 MB. Resize it before importing.');
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}
