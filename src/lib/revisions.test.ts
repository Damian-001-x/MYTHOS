import { describe, expect, it } from 'vitest';
import { createSampleWorkspace, restoreRevision, snapshotEntry, updateEntry } from './archive';
import { compareSnapshots, diffLines, type DiffChunk } from './revisions';

function reconstruct(chunks: DiffChunk[], omit: DiffChunk['kind']) {
  return chunks
    .filter((chunk) => chunk.kind !== omit)
    .map((chunk) => chunk.text)
    .join('\n');
}

describe('revision comparisons', () => {
  it('compares each saved snapshot field without including mutable entry metadata', () => {
    const original = snapshotEntry(createSampleWorkspace().entries[0]);
    const changed = {
      ...original,
      title: 'Another title',
      type: 'Custom' as const,
      customType: 'Legend',
      status: 'Draft' as const,
      summary: 'Different',
      body: 'New notes',
      aliases: ['One', 'Two'],
      tags: ['Tag'],
      fields: [{ label: 'Home', value: 'Elsewhere' }],
      eventDate: '42',
      eventEndDate: '43',
      datePrecision: 'Range' as const,
      eventEra: 'The age of stars',
      eventCalendar: 'The old calendar',
      eventOrder: 0,
      image: '',
    };
    expect(compareSnapshots(original, original)).toEqual([]);
    expect(compareSnapshots(original, changed).map((change) => change.label)).toEqual([
      'Title',
      'Type',
      'Custom type',
      'Status',
      'Summary',
      'Story & notes',
      'Aliases',
      'Tags',
      'Details',
      'Date',
      'End date',
      'Date precision',
      'Era',
      'Calendar',
      'Timeline order',
      'Cover',
    ]);
    expect(
      compareSnapshots(original, changed).find((change) => change.label === 'Timeline order')?.after,
    ).toBe('0');
  });

  it('distinguishes arrays and structured fields even when their values contain delimiters', () => {
    const original = snapshotEntry(createSampleWorkspace().entries[0]);
    const a = { ...original, aliases: ['A', 'B'], fields: [{ label: 'A: B', value: 'C' }] };
    const b = { ...original, aliases: ['A\n• "B"'], fields: [{ label: 'A', value: 'B: C' }] };
    const changes = compareSnapshots(a, b);
    expect(changes.map((change) => change.label)).toEqual(['Aliases', 'Details']);
    expect(changes.every((change) => change.before !== change.after)).toBe(true);
  });

  it('marks added, removed and unchanged lines and reconstructs both versions', () => {
    const before = 'A beginning\nAn old line\nA shared line\n';
    const after = 'A beginning\nA new line\nA shared line\nAn ending';
    const diff = diffLines(before, after);
    expect(diff.coarse).toBe(false);
    expect(diff.chunks.map((chunk) => chunk.kind)).toEqual([
      'unchanged',
      'removed',
      'added',
      'unchanged',
      'removed',
      'added',
    ]);
    expect(reconstruct(diff.chunks, 'added')).toBe(before);
    expect(reconstruct(diff.chunks, 'removed')).toBe(after);
    expect(diffLines('', '').chunks).toEqual([]);
    expect(reconstruct(diffLines('', '\n').chunks, 'removed')).toBe('\n');
  });

  it('bounds expensive diffs while preserving all text in labeled blocks', () => {
    const before = Array.from({ length: 1000 }, (_, i) => `old ${i}`).join('\n');
    const after = Array.from({ length: 1000 }, (_, i) => `new ${i}`).join('\n');
    const diff = diffLines(before, after);
    expect(diff.coarse).toBe(true);
    expect(diff.chunks.map((chunk) => chunk.kind)).toEqual(['removed', 'added']);
    expect(reconstruct(diff.chunks, 'added')).toBe(before);
    expect(reconstruct(diff.chunks, 'removed')).toBe(after);
  });

  it('round-trips empty lines, trailing newlines and maximum-size notes', () => {
    const pairs = [
      ['', 'first'],
      ['first', ''],
      ['A\n', '\nA'],
      ['one\n\nthree', 'one\ntwo\n\nthree'],
      ['\n\n', '\n'],
      ['old\r\nline', 'new\r\nline'],
      ['a\n'.repeat(25_000), 'b\n'.repeat(25_000)],
    ];
    for (const [before, after] of pairs) {
      const diff = diffLines(before, after);
      expect(reconstruct(diff.chunks, 'added')).toBe(before);
      expect(reconstruct(diff.chunks, 'removed')).toBe(after);
    }
  });

  it('does not restore an ambiguous imported revision ID', () => {
    const original = createSampleWorkspace().entries[0];
    const changed = updateEntry(original, { ...snapshotEntry(original), title: 'New title' });
    const ambiguous = {
      ...changed,
      revisions: [changed.revisions[0], { ...changed.revisions[0], snapshot: snapshotEntry(changed) }],
    };
    expect(restoreRevision(ambiguous, changed.revisions[0].id)).toBe(ambiguous);
  });
});
