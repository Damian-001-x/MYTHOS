import { describe, expect, it, vi } from 'vitest';
import { createSampleWorkspace, workspaceLimits, workspaceSchema } from './archive';
import {
  applyMarkdownImport,
  MARKDOWN_IMPORT_LIMITS,
  parseMarkdownDocument,
  planMarkdownImport,
  readMarkdownDocument,
  type MarkdownImportItem,
} from './markdown-import';

function item(index: number, title: string, changes: Partial<MarkdownImportItem> = {}): MarkdownImportItem {
  return {
    index,
    fileName: `${index}.md`,
    title,
    body: `Notes for ${title}`,
    type: 'Lore',
    customType: '',
    selected: true,
    ...changes,
  };
}

describe('Markdown file parsing', () => {
  it('uses a leading H1, normalizes line endings and preserves the indentation of notes', () => {
    expect(
      parseMarkdownDocument('notes.md', '\uFEFF\r\n# The Keeper\r\n\r\n    indented code\r\nnext\r'),
    ).toEqual({
      ok: true,
      document: { title: 'The Keeper', body: '    indented code\nnext\n' },
    });
    expect(parseMarkdownDocument('A filename.MARKDOWN', '## A section\nContent')).toEqual({
      ok: true,
      document: { title: 'A filename', body: '## A section\nContent' },
    });
    expect(parseMarkdownDocument('fallback.md', '---\ntitle: Original\n---\n# Heading')).toEqual({
      ok: true,
      document: { title: 'fallback', body: '---\ntitle: Original\n---\n# Heading' },
    });
  });

  it('rejects unsupported files, null characters and notes beyond the archive limit without truncation', () => {
    expect(parseMarkdownDocument('notes.txt', 'hello')).toMatchObject({
      ok: false,
      message: expect.stringContaining('.md'),
    });
    expect(parseMarkdownDocument('notes.md', 'bad\u0000content')).toMatchObject({
      ok: false,
      message: expect.stringContaining('null'),
    });
    expect(parseMarkdownDocument('notes.md', 'a'.repeat(50_001))).toMatchObject({
      ok: false,
      message: expect.stringContaining('50,000'),
    });
    const atLimit = parseMarkdownDocument('notes.md', 'a'.repeat(50_000));
    expect(atLimit.ok && atLimit.document.body.length).toBe(50_000);
    expect(parseMarkdownDocument('notes.md', `# ${'x'.repeat(121)}\nbody`)).toMatchObject({
      ok: true,
      document: { title: 'x'.repeat(121), body: 'body' },
    });
  });

  it('limits reads and rejects invalid UTF-8 or unreadable files rather than replacing bytes', async () => {
    const oversizedRead = vi.fn(async () => new ArrayBuffer(0));
    const oversized = await readMarkdownDocument({
      name: 'large.md',
      size: MARKDOWN_IMPORT_LIMITS.fileBytes + 1,
      arrayBuffer: oversizedRead,
    });
    expect(oversized).toMatchObject({ ok: false, message: expect.stringContaining('200 KB') });
    expect(oversizedRead).not.toHaveBeenCalled();
    const invalid = await readMarkdownDocument({
      name: 'bad.md',
      size: 2,
      arrayBuffer: async () => new Uint8Array([0xc3, 0x28]).buffer,
    });
    expect(invalid).toMatchObject({ ok: false, message: expect.stringContaining('UTF-8') });
    const unreadable = await readMarkdownDocument({
      name: 'bad.md',
      size: 1,
      arrayBuffer: async () => {
        throw new Error('denied');
      },
    });
    expect(unreadable).toMatchObject({ ok: false, message: expect.stringContaining('read') });
    const falsified = await readMarkdownDocument({
      name: 'bad.md',
      size: 1,
      arrayBuffer: async () => new ArrayBuffer(MARKDOWN_IMPORT_LIMITS.fileBytes + 1),
    });
    expect(falsified).toMatchObject({ ok: false, message: expect.stringContaining('200 KB') });
  });
});

describe('multi-file Markdown import', () => {
  it('detects normalized matches in archived entries and earlier selected files', () => {
    const archive = createSampleWorkspace();
    archive.entries[0].archivedAt = '2025-01-01T00:00:00.000Z';
    const inputs = [
      item(0, 'ｅｌｏｗｅｎ　ｖｅｙｒ'),
      item(1, 'A New Story'),
      item(2, 'a new story'),
      item(3, 'Ignored', { selected: false }),
      item(4, ''),
    ];
    const skip = planMarkdownImport(archive, inputs, 'skip');
    expect(skip.rows.map((row) => [row.status, row.match])).toEqual([
      ['skipped', 'archive'],
      ['ready', null],
      ['skipped', 'batch'],
      ['unselected', null],
      ['invalid', null],
    ]);
    expect(skip).toMatchObject({ ready: 1, skipped: 2, unselected: 1, invalid: 1 });
    const keep = planMarkdownImport(archive, inputs, 'keep');
    expect(keep).toMatchObject({ ready: 3, skipped: 0, unselected: 1, invalid: 1 });
    inputs[1].selected = false;
    const afterDeselect = planMarkdownImport(archive, inputs, 'skip');
    expect(afterDeselect.rows[2]).toMatchObject({ status: 'ready', match: null });
    inputs[0].title = 'A different title';
    expect(planMarkdownImport(archive, inputs, 'skip').rows[0].status).toBe('ready');
  });

  it('requires a valid custom type and allows invalid unchecked files to be ignored', () => {
    const archive = createSampleWorkspace();
    const inputs = [item(0, 'The Ledger', { type: 'Custom' }), item(1, 'New lore')];
    expect(planMarkdownImport(archive, inputs, 'skip').rows[0]).toMatchObject({
      status: 'invalid',
      message: expect.stringContaining('custom type'),
    });
    expect(applyMarkdownImport(archive, inputs, 'skip')).toMatchObject({ ok: false });
    inputs[0].customType = '  Chronicle  ';
    const plan = planMarkdownImport(archive, inputs, 'skip');
    expect(plan.rows[0].snapshot).toMatchObject({ type: 'Custom', customType: 'Chronicle', status: 'Draft' });
    inputs[0].selected = false;
    inputs[0].title = '';
    expect(planMarkdownImport(archive, inputs, 'skip').invalid).toBe(0);
  });

  it('atomically adds new entries with unique IDs and preserves the complete original archive', () => {
    const archive = createSampleWorkspace();
    const original = structuredClone(archive);
    const inputs = [
      item(0, 'First', { type: 'Character', body: '  preserved' }),
      item(1, 'Second', { type: 'Custom', customType: 'Tale' }),
      item(2, archive.entries[0].title),
    ];
    const generator = vi
      .fn()
      .mockReturnValueOnce(archive.entries[0].id)
      .mockReturnValueOnce('new-1')
      .mockReturnValueOnce('new-1')
      .mockReturnValueOnce('new-2');
    const result = applyMarkdownImport(archive, inputs, 'skip', '2025-03-01T00:00:00.000Z', generator);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan).toMatchObject({ ready: 2, skipped: 1 });
    expect(result.workspace.entries.slice(0, 2)).toMatchObject([
      {
        id: 'new-1',
        title: 'First',
        type: 'Character',
        body: '  preserved',
        status: 'Draft',
        revisions: [],
        favorite: false,
      },
      { id: 'new-2', title: 'Second', type: 'Custom', customType: 'Tale', status: 'Draft' },
    ]);
    expect(result.workspace.entries.slice(2)).toEqual(original.entries);
    expect(result.workspace.relationships).toEqual(original.relationships);
    expect(result.workspace.collections).toEqual(original.collections);
    expect(result.workspace.savedViews).toEqual(original.savedViews);
    expect(workspaceSchema.parse(JSON.parse(JSON.stringify(result.workspace)))).toEqual(result.workspace);
    expect(archive).toEqual(original);
  });

  it('rejects capacity, ID, count and validation failures without changing anything', () => {
    const archive = createSampleWorkspace();
    const original = structuredClone(archive);
    expect(applyMarkdownImport(archive, [item(0, 'Valid'), item(1, '')], 'skip')).toMatchObject({
      ok: false,
      message: expect.stringContaining('attention'),
    });
    expect(
      applyMarkdownImport(archive, [item(0, 'Valid')], 'skip', undefined, () => archive.entries[0].id),
    ).toMatchObject({ ok: false, message: expect.stringContaining('IDs') });
    expect(applyMarkdownImport(archive, [], 'skip')).toMatchObject({ ok: false });
    expect(
      applyMarkdownImport(
        archive,
        Array.from({ length: 51 }, (_, index) => item(index, `Title ${index}`)),
        'skip',
      ),
    ).toMatchObject({ ok: false, message: expect.stringContaining('50') });
    const nearLimit = {
      ...archive,
      entries: Array.from({ length: workspaceLimits.entries - 1 }, (_, index) => ({
        ...archive.entries[0],
        id: `entry-${index}`,
      })),
    };
    expect(applyMarkdownImport(nearLimit, [item(0, 'One'), item(1, 'Two')], 'skip')).toMatchObject({
      ok: false,
      message: expect.stringContaining('5,000'),
    });
    expect(archive).toEqual(original);
  });
});
