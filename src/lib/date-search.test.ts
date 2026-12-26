import { describe, expect, it } from 'vitest';
import { appendDateCondition } from './date-search';
import { parseAdvancedSearch, searchArchiveQuery } from './advanced-search';
import { createSampleWorkspace, searchEntries } from './archive';

describe('date search picker', () => {
  it('adds UTC-day comparisons to blank or existing advanced searches', () => {
    expect(appendDateCondition('', 'created', '>=', '2024-02-29')).toEqual({
      ok: true,
      query: '? created:>=2024-02-29',
    });
    expect(appendDateCondition('   ? type:Character -status:Draft  ', 'updated', '<=', '2024-03-01')).toEqual(
      {
        ok: true,
        query: '? type:Character -status:Draft updated:<=2024-03-01',
      },
    );
    for (const comparison of ['=', '<', '<=', '>', '>='] as const) {
      const result = appendDateCondition('', 'created', comparison, '2024-02-29');
      expect(result.ok).toBe(true);
      if (result.ok) expect(parseAdvancedSearch(result.query)).toMatchObject({ advanced: true, error: null });
    }
  });

  it('preserves literal substring matches, including punctuation, quotes and backslashes', () => {
    const workspace = createSampleWorkspace();
    workspace.entries[0].body = 'A path \\ to "Star: Warden"\ncontinued';
    const terms = [
      'Elowen',
      ' Astral Compass ',
      '?literal',
      'the',
      '"Star: Warden"',
      '\\ to "Star: Warden"\ncontinued',
      'not found',
      '?',
    ];
    for (const term of terms) {
      const result = appendDateCondition(term, 'created', '<=', '9999-12-31');
      expect(result.ok, term).toBe(true);
      if (!result.ok) continue;
      expect(
        searchArchiveQuery(workspace.entries, workspace.relationships, result.query).entries,
        term,
      ).toEqual(searchEntries(workspace.entries, workspace.relationships, term));
    }
  });

  it('combines a literal term with a restrictive date without modifying the workspace', () => {
    const workspace = createSampleWorkspace();
    workspace.entries[0].createdAt = '2024-02-29T23:59:59.999Z';
    workspace.entries[1].createdAt = '2024-03-01T00:00:00.000Z';
    workspace.entries[0].summary = workspace.entries[1].summary = 'common';
    const before = structuredClone(workspace);
    const result = appendDateCondition('common', 'created', '<=', '2024-02-29');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        searchArchiveQuery(workspace.entries, workspace.relationships, result.query).entries.map(
          ({ id }) => id,
        ),
      ).toEqual([workspace.entries[0].id]);
    }
    expect(workspace).toEqual(before);
  });

  it('rejects invalid dates or conditions without replacing the current query', () => {
    for (const day of ['', '2023-02-29', '2024-04-31', '2024-2-01', '2024-03-01 updated:2024-01-01']) {
      expect(appendDateCondition('Elowen', 'created', '>=', day)).toEqual({
        ok: false,
        message: 'Choose a valid UTC calendar date.',
      });
    }
    expect(appendDateCondition('? unknown:value', 'created', '=', '2024-02-29')).toMatchObject({ ok: false });
    expect(appendDateCondition('? ', 'created', '=', '2024-02-29')).toMatchObject({ ok: false });
    expect(appendDateCondition('? title:"unclosed', 'created', '=', '2024-02-29')).toMatchObject({
      ok: false,
    });
    expect(
      appendDateCondition(`? ${Array(16).fill('tag:x').join(' ')}`, 'created', '=', '2024-02-29'),
    ).toMatchObject({ ok: false });
    expect(appendDateCondition('x'.repeat(201), 'updated', '=', '2024-02-29')).toMatchObject({ ok: false });
    expect(
      appendDateCondition(
        `? text:${'x'.repeat(200)} text:${'y'.repeat(200)} text:${'z'.repeat(75)}`,
        'created',
        '=',
        '2024-02-29',
      ),
    ).toEqual({ ok: false, message: 'The combined search would exceed 500 characters.' });
  });
});
