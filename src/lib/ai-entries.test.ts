import { describe, expect, it } from 'vitest';
import {
  AI_NEW_ENTRY_LIMIT,
  applyAiEntryBatch,
  completeEntryQuestion,
  completionChanges,
  completionContext,
  createEntriesQuestion,
  parseAiEntryResponse,
  proposedNewEntry,
} from './ai-entries';
import {
  createBlankWorkspace,
  createSampleWorkspace,
  entryTypes,
  snapshotEntry,
  type Entry,
} from './archive';
import { assistantRequestFits } from './assistant';

const now = '2026-12-22T12:00:00.000Z';
const response = (entries: unknown[]) => JSON.stringify({ entries });
const proposal = (value: Record<string, unknown>) => parseAiEntryResponse(response([value]), 1)[0];

function sparseEntry(): Entry {
  return {
    ...createSampleWorkspace().entries[0],
    id: 'target',
    title: 'Aster',
    summary: 'Existing description',
    body: 'Existing notes',
    aliases: ['Old name'],
    tags: ['Canon tag'],
    fields: [
      { label: 'Origin', value: 'Already written' },
      { label: 'Fears', value: '' },
    ],
    revisions: [],
  };
}

describe('AI entry proposals', () => {
  it('uses only bounded JSON and ignores model-controlled archive metadata', () => {
    const raw = {
      title: '  The Lantern  ',
      type: 'Artifact',
      status: 'Canon',
      id: 'model-id',
      favorite: true,
      image: 'https://example.invalid/remote.png',
      relationships: [{ target: 'secret' }],
      aliases: [' Lamp ', 'lamp', 'bad,alias'],
      tags: ['Magic', 'magic', ''],
      fields: [
        { label: '  Origin ', value: '  A tower  ' },
        { label: 'origin', value: 'Different' },
        { label: '', value: 'ignored' },
      ],
    };
    const [parsed] = parseAiEntryResponse(`\`\`\`json\n${response([raw])}\n\`\`\``, 1);
    expect(parsed.aliases).toEqual(['Lamp']);
    expect(parsed.tags).toEqual(['Magic']);
    expect(parsed.fields).toEqual([{ label: 'Origin', value: 'A tower' }]);
    const snapshot = proposedNewEntry(parsed, 'Mixed', '');
    expect(snapshot).toMatchObject({ title: 'The Lantern', type: 'Artifact', status: 'Draft', image: '' });
    expect(snapshot).not.toHaveProperty('id');
    expect(snapshot).not.toHaveProperty('relationships');
  });

  it('supports every fixed entry type and mixed output, including events and custom types', () => {
    for (const type of entryTypes) {
      const parsed = proposal({
        title: `${type} idea`,
        type: 'World',
        customType: 'Model custom type',
        eventDate: 'Year 40',
        eventOrder: 40,
      });
      const fixed = proposedNewEntry(parsed, type, 'Deity');
      expect(fixed.type).toBe(type);
      expect(fixed.customType).toBe(type === 'Custom' ? 'Deity' : '');
      expect(fixed.eventDate).toBe(type === 'Event' ? 'Year 40' : '');
      expect(fixed.eventOrder).toBe(type === 'Event' ? 40 : null);
    }
    expect(
      proposedNewEntry(proposal({ title: 'A god', type: 'Custom', customType: 'Deity' }), 'Mixed', ''),
    ).toMatchObject({ type: 'Custom', customType: 'Deity' });
    expect(() => proposedNewEntry(proposal({ title: 'No type' }), 'Mixed', '')).toThrow(/name or type/);
    expect(() => proposedNewEntry(proposal({ type: 'Lore' }), 'Mixed', '')).toThrow(/name or type/);
  });

  it('rejects malformed, excessive, missing, null-containing and oversized responses without partial results', () => {
    expect(() => parseAiEntryResponse('not JSON', 1)).toThrow(/valid entry data/);
    expect(() => parseAiEntryResponse(`${response([{ title: 'A' }])} commentary`, 1)).toThrow();
    expect(() => parseAiEntryResponse(response([]), 1)).toThrow();
    expect(() => parseAiEntryResponse(response([{ title: 'A' }, { title: 'B' }]), 1)).toThrow();
    expect(() =>
      parseAiEntryResponse(response(Array.from({ length: 6 }, () => ({ title: 'A' }))), 5),
    ).toThrow();
    expect(() => parseAiEntryResponse(response([{ title: 'A\u0000B' }]), 1)).toThrow();
    expect(() => parseAiEntryResponse(response([{ title: 'A', body: 'x'.repeat(8001) }]), 1)).toThrow();
    expect(() => parseAiEntryResponse(response([{ title: 'A', type: 'Not a type' }]), 1)).toThrow();
    expect(() => parseAiEntryResponse(response([{ title: 'A' }]), AI_NEW_ENTRY_LIMIT + 1)).toThrow();
  });

  it('constructs reviewable, size-limited requests without IDs, covers, revisions, or other entries', () => {
    const entry = sparseEntry();
    entry.fields.push({ label: 'Private detail', value: 'a'.repeat(2000) });
    entry.body = 'b'.repeat(50_000);
    entry.image = 'data:image/png;base64,PRIVATE_COVER';
    entry.revisions = [{ id: 'PRIVATE_REVISION', savedAt: now, snapshot: snapshotEntry(entry) }];
    const context = completionContext(entry);
    expect(context.length).toBeLessThanOrEqual(6500);
    expect(context).toContain('Aster');
    expect(context).toContain('Private detail');
    expect(context).toContain('[truncated]');
    expect(context).not.toContain('PRIVATE_COVER');
    expect(context).not.toContain('PRIVATE_REVISION');
    expect(context).not.toContain('Elowen Veyr');
    expect(context).not.toContain('target');
    expect(
      assistantRequestFits(
        completeEntryQuestion('Be imaginative.'),
        context,
        'gemini-primary',
        'gemini-test',
      ),
    ).toBe(true);
    expect(
      assistantRequestFits(
        createEntriesQuestion('A hidden temple', 3, 'Lore', ''),
        '',
        'gemini-primary',
        'gemini-test',
      ),
    ).toBe(true);
  });
});

describe('AI entry application', () => {
  const idea = proposal({
    title: 'New name must not be used',
    type: 'World',
    summary: 'Replacement description',
    body: 'New continuation.',
    aliases: ['Another name'],
    tags: ['new tag'],
    fields: [
      { label: 'origin', value: 'Replacement origin' },
      { label: 'fears', value: 'Silence' },
      { label: 'Motivation', value: 'Find home' },
    ],
  });

  it('automatically fills blanks without replacing existing content or metadata and saves a revision', () => {
    const entry = sparseEntry();
    const workspace = { ...createBlankWorkspace('Test'), entries: [entry] };
    const available = completionChanges(entry, idea, 'automatic');
    expect(available.map((change) => change.id)).toEqual(['detail:fears', 'detail:motivation']);
    const result = applyAiEntryBatch(
      workspace,
      {
        kind: 'complete',
        mode: 'automatic',
        entries: [
          {
            id: entry.id,
            updatedAt: entry.updatedAt,
            expected: snapshotEntry(entry),
            proposal: idea,
            selected: available.map((c) => c.id),
          },
        ],
      },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const updated = result.workspace.entries[0];
    expect(result).toMatchObject({ completed: 1, changes: 2 });
    expect(updated).toMatchObject({
      id: entry.id,
      title: 'Aster',
      type: 'Character',
      status: entry.status,
      image: entry.image,
      summary: 'Existing description',
      body: 'Existing notes',
      aliases: ['Old name'],
      tags: ['Canon tag'],
      favorite: entry.favorite,
      fields: [
        { label: 'Origin', value: 'Already written' },
        { label: 'Fears', value: 'Silence' },
        { label: 'Motivation', value: 'Find home' },
      ],
    });
    expect(updated.revisions).toHaveLength(1);
    expect(updated.revisions[0].snapshot).toEqual(snapshotEntry(entry));
    expect(updated.updatedAt).toBe(now);
  });

  it('lets review explicitly select append-only changes without changing unchecked suggestions', () => {
    const entry = sparseEntry();
    const changes = completionChanges(entry, idea, 'review');
    expect(changes.find((change) => change.id === 'append-body')?.defaultSelected).toBe(false);
    expect(changes.find((change) => change.id === 'tags')?.defaultSelected).toBe(false);
    const result = applyAiEntryBatch(
      { ...createBlankWorkspace('Test'), entries: [entry] },
      {
        kind: 'complete',
        mode: 'review',
        entries: [
          {
            id: entry.id,
            updatedAt: entry.updatedAt,
            expected: snapshotEntry(entry),
            proposal: idea,
            selected: ['append-body', 'tags'],
          },
        ],
      },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.workspace.entries[0].body).toBe('Existing notes\n\nNew continuation.');
    expect(result.workspace.entries[0].tags).toEqual(['Canon tag', 'new tag']);
    expect(result.workspace.entries[0].fields).toEqual(entry.fields);
    expect(result.workspace.entries[0].aliases).toEqual(['Old name']);
  });

  it('never overwrites timeline fields or ambiguous repeated detail labels', () => {
    const entry = {
      ...sparseEntry(),
      type: 'Event' as const,
      eventDate: 'Existing date',
      eventOrder: 4,
      datePrecision: 'Unknown' as const,
      eventEndDate: '',
      eventEra: '',
      eventCalendar: '',
      fields: [
        { label: 'Cause', value: '' },
        { label: 'cause', value: 'A known cause' },
      ],
    };
    const eventIdea = proposal({
      eventDate: 'New date',
      eventOrder: 9,
      datePrecision: 'Exact',
      eventEndDate: 'Year 2',
      eventEra: 'Old Age',
      fields: [{ label: 'cause', value: 'Unsafe' }],
    });
    const changes = completionChanges(entry, eventIdea, 'automatic');
    expect(changes.map((c) => c.id)).toEqual(['eventEra']);
    const unspecified = { ...entry, eventDate: '', datePrecision: 'Unspecified' as const };
    expect(completionChanges(unspecified, eventIdea, 'automatic').map((c) => c.id)).toEqual([
      'eventDate',
      'eventEndDate',
      'datePrecision',
      'eventEra',
    ]);
  });

  it('rejects stale or archived targets atomically, even after earlier valid suggestions', () => {
    const first = sparseEntry();
    const second = { ...sparseEntry(), id: 'second', title: 'Beryl' };
    const workspace = { ...createBlankWorkspace('Test'), entries: [first, second] };
    const row = (entry: Entry) => ({
      id: entry.id,
      updatedAt: entry.updatedAt,
      expected: snapshotEntry(entry),
      proposal: idea,
      selected: ['detail:fears'],
    });
    const result = applyAiEntryBatch(
      workspace,
      {
        kind: 'complete',
        mode: 'automatic',
        entries: [row(first), { ...row(second), expected: { ...snapshotEntry(second), title: 'Old title' } }],
      },
      now,
    );
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/changed/) });
    expect(first.fields[1].value).toBe('');
    const archived = { ...second, archivedAt: now };
    expect(
      applyAiEntryBatch(
        { ...workspace, entries: [first, archived] },
        { kind: 'complete', mode: 'automatic', entries: [row(second)] },
        now,
      ),
    ).toMatchObject({ ok: false });
  });

  it('adds only selected valid Draft entries, skips duplicate titles including archived entries, and validates IDs', () => {
    const original = { ...sparseEntry(), archivedAt: now };
    const workspace = { ...createBlankWorkspace('Test'), entries: [original] };
    const make = (title: string) => proposedNewEntry(proposal({ title, type: 'World' }), 'Mixed', '');
    let count = 0;
    const result = applyAiEntryBatch(
      workspace,
      { kind: 'create', entries: [make('Ａｓｔｅｒ'), make('New'), make('new')] },
      now,
      () => `generated-${++count}`,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result).toMatchObject({ added: 1, skipped: 2 });
    expect(result.workspace.entries[0]).toMatchObject({
      title: 'New',
      id: 'generated-1',
      status: 'Draft',
      favorite: false,
      archivedAt: null,
      revisions: [],
    });
    expect(
      applyAiEntryBatch(
        workspace,
        { kind: 'create', entries: [{ ...make('Other'), image: '/images/a.png' }] },
        now,
      ),
    ).toMatchObject({ ok: false });
    expect(
      applyAiEntryBatch(workspace, { kind: 'create', entries: [make('Other')] }, now, () => 'target'),
    ).toMatchObject({ ok: false });
  });
});
