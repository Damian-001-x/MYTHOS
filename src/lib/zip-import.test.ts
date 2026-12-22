import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { createSampleWorkspace } from './archive';
import { makeMarkdownZip } from './zip';
import { readMarkdownZip, ZIP_IMPORT_LIMITS } from './zip-import';

function zipFile(bytes: Uint8Array, name = 'archive.zip') {
  return { name, size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer };
}

function metadata(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const central = view.getUint32(end + 16, true);
  const local = view.getUint32(central + 42, true);
  return { view, central, local };
}

describe('bounded Markdown ZIP import', () => {
  it('reads UTF-8 Markdown from directories, ignores media and a root README, and reports text errors', async () => {
    const bytes = zipSync({
      'README.md': strToU8('# Package description\nNot an entry.'),
      'entries/one.md': strToU8('# The first keeper\n\n    Indented lore ✨'),
      'entries/二.markdown': strToU8('A filename with no heading.'),
      'entries/bad.md': new Uint8Array([0xc3, 0x28]),
      'media/cover.png': new Uint8Array([1, 2, 3]),
      'other.txt': strToU8('Not Markdown'),
    });
    const result = await readMarkdownZip(zipFile(bytes));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skippedReadme).toBe(true);
    expect(result.files.map((item) => item.path)).toEqual([
      'entries/one.md',
      'entries/二.markdown',
      'entries/bad.md',
    ]);
    expect(result.files[0].result).toEqual({
      ok: true,
      document: { title: 'The first keeper', body: '    Indented lore ✨' },
    });
    expect(result.files[1].result).toEqual({
      ok: true,
      document: { title: '二', body: 'A filename with no heading.' },
    });
    expect(result.files[2].result).toMatchObject({ ok: false, message: expect.stringContaining('UTF-8') });
  });

  it('can preview the app’s own readable ZIP without treating its README or covers as entries', async () => {
    const archive = createSampleWorkspace();
    archive.entries.forEach((entry) => (entry.image = ''));
    const bytes = await makeMarkdownZip(archive);
    const result = await readMarkdownZip(zipFile(bytes));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skippedReadme).toBe(true);
    expect(result.files).toHaveLength(archive.entries.filter((entry) => !entry.archivedAt).length);
    expect(result.files.every((item) => item.path.startsWith('entries/') && item.result.ok)).toBe(true);
    expect(result.files[0].result).toMatchObject({ ok: true, document: { title: archive.entries[0].title } });
  });

  it('keeps an ordinary README when the ZIP has no entries directory', async () => {
    const result = await readMarkdownZip(zipFile(zipSync({ 'README.md': strToU8('# A story\nNotes') })));
    expect(result).toMatchObject({
      ok: true,
      skippedReadme: false,
      files: [{ path: 'README.md', result: { ok: true, document: { title: 'A story' } } }],
    });
  });

  it('checks the compressed file size before and after reading', async () => {
    const read = vi.fn(async () => new ArrayBuffer(0));
    expect(
      await readMarkdownZip({
        name: 'huge.zip',
        size: ZIP_IMPORT_LIMITS.archiveBytes + 1,
        arrayBuffer: read,
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining('20 MB') });
    expect(read).not.toHaveBeenCalled();
    expect(
      await readMarkdownZip({
        name: 'misreported.zip',
        size: 1,
        arrayBuffer: async () => new ArrayBuffer(ZIP_IMPORT_LIMITS.archiveBytes + 1),
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining('20 MB') });
    expect(await readMarkdownZip(zipFile(new Uint8Array([1, 2, 3]), 'file.txt'))).toMatchObject({
      ok: false,
      message: expect.stringContaining('.zip'),
    });
  });

  it('rejects unsafe paths, too many files, too-large expanded text and empty ZIPs', async () => {
    expect(await readMarkdownZip(zipFile(zipSync({ '../escape.md': strToU8('# Escape') })))).toMatchObject({
      ok: false,
      message: expect.stringContaining('unsafe'),
    });
    const files = Object.fromEntries(
      Array.from({ length: 51 }, (_, index) => [`${index}.md`, strToU8('# A note')]),
    );
    expect(await readMarkdownZip(zipFile(zipSync(files)))).toMatchObject({
      ok: false,
      message: expect.stringContaining('50'),
    });
    expect(
      await readMarkdownZip(zipFile(zipSync({ 'large.md': strToU8('a'.repeat(200_001)) }))),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining('200 KB'),
    });
    expect(await readMarkdownZip(zipFile(zipSync({ 'image.png': new Uint8Array([1]) })))).toMatchObject({
      ok: false,
      message: expect.stringContaining('Markdown'),
    });
  });

  it('rejects files whose true expanded size exceeds a falsified declared size', async () => {
    const bytes = zipSync({ 'bomb.md': strToU8('a'.repeat(50_000)) }, { level: 9 });
    const { view, central, local } = metadata(bytes);
    view.setUint32(central + 24, 10, true);
    view.setUint32(local + 22, 10, true);
    expect(await readMarkdownZip(zipFile(bytes))).toMatchObject({
      ok: false,
      message: expect.stringContaining('expands beyond'),
    });
  });

  it('rejects CRC errors, symbolic links, encrypted files and inconsistent local headers', async () => {
    const original = zipSync({ 'story.md': strToU8('# Story\nSafe text') });
    const corrupted = original.slice();
    let parsed = metadata(corrupted);
    parsed.view.setUint32(parsed.central + 16, 0x12345678, true);
    parsed.view.setUint32(parsed.local + 14, 0x12345678, true);
    expect(await readMarkdownZip(zipFile(corrupted))).toMatchObject({
      ok: false,
      message: expect.stringContaining('integrity'),
    });

    const symlink = original.slice();
    parsed = metadata(symlink);
    parsed.view.setUint16(parsed.central + 4, 0x0314, true);
    parsed.view.setUint32(parsed.central + 38, 0xa0000000, true);
    expect(await readMarkdownZip(zipFile(symlink))).toMatchObject({
      ok: false,
      message: expect.stringContaining('symbolic link'),
    });

    const encrypted = original.slice();
    parsed = metadata(encrypted);
    parsed.view.setUint16(parsed.central + 8, 1, true);
    parsed.view.setUint16(parsed.local + 6, 1, true);
    expect(await readMarkdownZip(zipFile(encrypted))).toMatchObject({
      ok: false,
      message: expect.stringContaining('Encrypted'),
    });

    const mismatch = original.slice();
    parsed = metadata(mismatch);
    parsed.view.setUint16(parsed.local + 8, 99, true);
    expect(await readMarkdownZip(zipFile(mismatch))).toMatchObject({ ok: false });
  });

  it('does not import corrupt containers or accept a ZIP64 sentinel', async () => {
    expect(await readMarkdownZip(zipFile(new Uint8Array([80, 75, 3, 4])))).toMatchObject({ ok: false });
    const bytes = zipSync({ 'story.md': strToU8('# Story') });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint16(bytes.length - 22 + 10, 0xffff, true);
    view.setUint16(bytes.length - 22 + 8, 0xffff, true);
    expect(await readMarkdownZip(zipFile(bytes))).toMatchObject({
      ok: false,
      message: expect.stringContaining('ZIP64'),
    });
  });
});
