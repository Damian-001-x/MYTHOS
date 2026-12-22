import { Inflate } from 'fflate';
import { MARKDOWN_IMPORT_LIMITS, parseMarkdownDocument, type MarkdownReadResult } from './markdown-import';

// ZIP files are read locally, never unpacked to the filesystem or uploaded.
// Limit both the container and the amount of selected text before inflating.
export const ZIP_IMPORT_LIMITS = {
  archiveBytes: 20_000_000,
  members: 250,
  compressedMarkdownBytes: 2_200_000,
} as const;

export type ZipMarkdownFile = { path: string; result: MarkdownReadResult };
export type ZipMarkdownResult =
  { ok: true; files: ZipMarkdownFile[]; skippedReadme: boolean } | { ok: false; message: string };

type Member = {
  path: string;
  flags: number;
  method: number;
  crc: number;
  compressed: number;
  original: number;
  localOffset: number;
  nameBytes: Uint8Array;
  externalAttributes: number;
  madeBy: number;
};

class InvalidZip extends Error {}

function invalid(message = 'This ZIP is invalid, damaged, or uses an unsupported format.'): never {
  throw new InvalidZip(message);
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function safePath(path: string): boolean {
  if (
    !path ||
    path.length > 512 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    /^[a-z]:/i.test(path) ||
    /[\u0000-\u001f\u007f]/.test(path)
  )
    return false;
  const parts = (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
  return parts.every((part) => !!part && part !== '.' && part !== '..' && part.length <= 255);
}

/** Inspect the ZIP32 central directory without allocating from its claimed sizes. */
function inspectZip(bytes: Uint8Array): { members: Member[]; centralOffset: number } {
  if (bytes.length < 22) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let end = -1;
  for (let position = bytes.length - 22; position >= Math.max(0, bytes.length - 65_557); position--) {
    if (u32(position) === 0x06054b50 && position + 22 + u16(position + 20) === bytes.length) {
      end = position;
      break;
    }
  }
  if (end < 0) invalid();
  const disk = u16(end + 4);
  const centralDisk = u16(end + 6);
  const diskCount = u16(end + 8);
  const count = u16(end + 10);
  const centralSize = u32(end + 12);
  const centralOffset = u32(end + 16);
  if (
    disk !== 0 ||
    centralDisk !== 0 ||
    diskCount !== count ||
    count === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    centralOffset + centralSize !== end
  )
    invalid('Only single-disk, non-ZIP64 archives are supported.');
  if (count > ZIP_IMPORT_LIMITS.members)
    invalid(`The ZIP may contain at most ${ZIP_IMPORT_LIMITS.members} files and folders.`);

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const members: Member[] = [];
  const names = new Set<string>();
  let cursor = centralOffset;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) invalid();
    const madeBy = u16(cursor + 4);
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const crc = u32(cursor + 16);
    const compressed = u32(cursor + 20);
    const original = u32(cursor + 24);
    const nameLength = u16(cursor + 28);
    const extraLength = u16(cursor + 30);
    const commentLength = u16(cursor + 32);
    const startDisk = u16(cursor + 34);
    const externalAttributes = u32(cursor + 38);
    const localOffset = u32(cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (
      next > end ||
      startDisk !== 0 ||
      compressed === 0xffffffff ||
      original === 0xffffffff ||
      localOffset === 0xffffffff
    )
      invalid();
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    let path: string;
    try {
      // ASCII and UTF-8 names are supported, even when a producer omitted the UTF-8 flag.
      path = decoder.decode(nameBytes);
    } catch {
      invalid('ZIP filenames must be valid UTF-8.');
    }
    if (!safePath(path)) invalid('The ZIP contains an unsafe or invalid filename.');
    if (names.has(path)) invalid('The ZIP contains duplicate paths. Rename them before importing.');
    names.add(path);
    members.push({
      path,
      flags,
      method,
      crc,
      compressed,
      original,
      localOffset,
      nameBytes,
      externalAttributes,
      madeBy,
    });
    cursor = next;
  }
  if (cursor !== end) invalid();
  return { members, centralOffset };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function readMember(bytes: Uint8Array, centralOffset: number, member: Member): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const offset = member.localOffset;
  if (offset + 30 > centralOffset || u32(offset) !== 0x04034b50) invalid();
  const flags = u16(offset + 6);
  const method = u16(offset + 8);
  const nameLength = u16(offset + 26);
  const extraLength = u16(offset + 28);
  const dataOffset = offset + 30 + nameLength + extraLength;
  if (
    flags !== member.flags ||
    method !== member.method ||
    dataOffset > centralOffset ||
    dataOffset + member.compressed > centralOffset ||
    !sameBytes(bytes.subarray(offset + 30, offset + 30 + nameLength), member.nameBytes)
  )
    invalid();
  // With a data descriptor, the central directory supplies the sizes and CRC.
  if (
    !(flags & 8) &&
    (u32(offset + 14) !== member.crc ||
      u32(offset + 18) !== member.compressed ||
      u32(offset + 22) !== member.original)
  )
    invalid();
  // Only ordinary stored/deflated text with no encryption is supported.
  if ((flags & ~0x080e) !== 0 || (method !== 0 && method !== 8))
    invalid('Encrypted or unsupported compressed Markdown files cannot be imported.');
  // Unix symlinks are never treated as regular Markdown documents.
  if (member.madeBy >>> 8 === 3 && ((member.externalAttributes >>> 16) & 0xf000) === 0xa000)
    invalid('The ZIP contains a Markdown symbolic link; import a regular file instead.');
  const compressed = bytes.subarray(dataOffset, dataOffset + member.compressed);
  let result: Uint8Array;
  if (method === 0) {
    if (member.compressed !== member.original) invalid();
    result = compressed;
  } else {
    if (!compressed.length) invalid();
    const chunks: Uint8Array[] = [];
    let length = 0;
    const inflater = new Inflate((chunk) => {
      length += chunk.length;
      // Check actual output as well as the untrusted central-directory size.
      if (length > member.original || length > MARKDOWN_IMPORT_LIMITS.fileBytes)
        invalid('A Markdown file expands beyond its declared size or the 200 KB limit.');
      if (chunk.length) chunks.push(chunk);
    });
    // Small compressed chunks bound the amount inflated between limit checks,
    // including when a malicious ZIP understates its uncompressed size.
    for (let position = 0; position < compressed.length; position += 512) {
      const end = Math.min(position + 512, compressed.length);
      inflater.push(compressed.subarray(position, end), end === compressed.length);
    }
    if (length !== member.original) invalid('A Markdown file has an incorrect uncompressed size.');
    result = new Uint8Array(length);
    let position = 0;
    for (const chunk of chunks) {
      result.set(chunk, position);
      position += chunk.length;
    }
  }
  if (crc32(result) !== member.crc) invalid('A Markdown file failed its ZIP integrity check.');
  return result;
}

/**
 * Import only UTF-8 Markdown, with a mandatory preview and no filesystem writes.
 * Media, other file types and a root README beside an entries/ directory are ignored.
 */
export async function readMarkdownZip(
  file: Pick<File, 'name' | 'size' | 'arrayBuffer'>,
): Promise<ZipMarkdownResult> {
  if (!/\.zip$/i.test(file.name)) return { ok: false, message: 'Choose a .zip file.' };
  if (file.size > ZIP_IMPORT_LIMITS.archiveBytes)
    return { ok: false, message: 'ZIP files must be 20 MB or smaller. No files were read.' };
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, message: 'Could not read this ZIP file.' };
  }
  if (buffer.byteLength > ZIP_IMPORT_LIMITS.archiveBytes)
    return { ok: false, message: 'ZIP files must be 20 MB or smaller.' };
  try {
    const bytes = new Uint8Array(buffer);
    const { members, centralOffset } = inspectZip(bytes);
    const markdown = members.filter(
      (member) => !member.path.endsWith('/') && /\.(?:md|markdown)$/i.test(member.path),
    );
    const hasEntries = markdown.some((member) => /^entries\/.+/i.test(member.path));
    const selected = markdown.filter((member) => !(hasEntries && /^readme\.md$/i.test(member.path)));
    const skippedReadme = selected.length !== markdown.length;
    if (!selected.length) invalid('This ZIP does not contain any importable Markdown files.');
    if (selected.length > MARKDOWN_IMPORT_LIMITS.files)
      invalid('The ZIP may contain at most 50 importable Markdown files.');
    if (selected.some((member) => member.original > MARKDOWN_IMPORT_LIMITS.fileBytes))
      invalid('Each Markdown file in the ZIP must be 200 KB or smaller.');
    if (selected.reduce((total, member) => total + member.original, 0) > MARKDOWN_IMPORT_LIMITS.totalBytes)
      invalid('Markdown files in the ZIP must total at most 2 MB when uncompressed.');
    if (
      selected.reduce((total, member) => total + member.compressed, 0) >
      ZIP_IMPORT_LIMITS.compressedMarkdownBytes
    )
      invalid('The compressed Markdown files in this ZIP are too large.');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const files = selected.map((member): ZipMarkdownFile => {
      const data = readMember(bytes, centralOffset, member);
      let contents: string;
      try {
        contents = decoder.decode(data);
      } catch {
        return { path: member.path, result: { ok: false, message: 'This file is not valid UTF-8 text.' } };
      }
      const name = member.path.split('/').pop()!;
      return { path: member.path, result: parseMarkdownDocument(name, contents) };
    });
    return { ok: true, files, skippedReadme };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof InvalidZip
          ? error.message
          : 'This ZIP is invalid, damaged, or uses an unsupported format.',
    };
  }
}
