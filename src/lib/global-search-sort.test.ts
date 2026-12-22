import { describe, expect, it } from 'vitest';
import { createSampleWorkspace, searchEntries, type Entry } from './archive';
import { sortGlobalSearchResults } from './global-search-sort';

const base = createSampleWorkspace().entries[0];
function entry(id: string, changes: Partial<Entry> = {}): Entry {
  return {
    ...structuredClone(base),
    id,
    title: `Unrelated ${id}`,
    aliases: [],
    tags: [],
    summary: '',
    body: '',
    fields: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-02T00:00:00.000Z',
    archivedAt: null,
    ...changes,
  };
}

describe('global search result ordering', () => {
  it('ranks the strongest literal match without adding, removing, or changing entries', () => {
    const items = [
      entry('body', { body: 'A beacon somewhere.' }),
      entry('field', { fields: [{ label: 'Role', value: 'A beacon keeper' }] }),
      entry('summary', { summary: 'A beacon keeper' }),
      entry('tag-part', { tags: ['Beacon keeper'] }),
      entry('tag-exact', { tags: ['Beacon'] }),
      entry('alias-part', { aliases: ['The Beacon'] }),
      entry('title-part', { title: 'The Beacon' }),
      entry('alias-prefix', { aliases: ['Beacon keeper'] }),
      entry('title-prefix', { title: 'Beacon keeper' }),
      entry('alias-exact', { aliases: ['BEACON'] }),
      entry('title-exact', { title: 'Beacon' }),
    ];
    const original = structuredClone(items);
    const matches = searchEntries(items, [], '  BEACON  ');
    expect(sortGlobalSearchResults(matches, '  BEACON  ', 'Relevance').map((item) => item.id)).toEqual([
      'title-exact',
      'alias-exact',
      'title-prefix',
      'alias-prefix',
      'title-part',
      'alias-part',
      'tag-exact',
      'tag-part',
      'summary',
      'field',
      'body',
    ]);
    expect(items).toEqual(original);
    expect(matches.map((item) => item.id)).toEqual(items.map((item) => item.id));
  });

  it('keeps relationship-only matches and sorts ties by edit time then original order', () => {
    const title = entry('title', { title: 'Beacon' });
    const neighbor = entry('neighbor', { updatedAt: '2024-08-01T00:00:00.000Z' });
    const first = entry('first', { body: 'Beacon', updatedAt: '2024-05-01T00:00:00.000Z' });
    const second = entry('second', { body: 'Beacon', updatedAt: first.updatedAt });
    const archived = entry('archived', { body: 'Beacon', archivedAt: '2024-06-01T00:00:00.000Z' });
    const items = [second, neighbor, first, archived, title];
    const relationships = [{ id: 'link', sourceId: 'neighbor', targetId: 'title', type: 'knows' }];
    const matches = searchEntries(items, relationships, 'Beacon');
    expect(sortGlobalSearchResults(matches, 'Beacon', 'Relevance').map((item) => item.id)).toEqual([
      'title',
      'neighbor',
      'second',
      'first',
    ]);
  });

  it('offers name, creation and update ordering and treats blank relevance as recent edits', () => {
    const items = [
      entry('z', {
        title: 'Zebra',
        createdAt: '2024-04-01T00:00:00.000Z',
        updatedAt: '2024-05-01T00:00:00.000Z',
      }),
      entry('a', {
        title: 'Apple',
        createdAt: '2024-02-01T00:00:00.000Z',
        updatedAt: '2024-07-01T00:00:00.000Z',
      }),
      entry('b', {
        title: 'Bird',
        createdAt: '2024-06-01T00:00:00.000Z',
        updatedAt: '2024-03-01T00:00:00.000Z',
      }),
    ];
    const ids = (sort: Parameters<typeof sortGlobalSearchResults>[2], query = '') =>
      sortGlobalSearchResults(items, query, sort).map((item) => item.id);
    expect(ids('Name A–Z')).toEqual(['a', 'b', 'z']);
    expect(ids('Newest created')).toEqual(['b', 'z', 'a']);
    expect(ids('Recently updated')).toEqual(['a', 'z', 'b']);
    expect(ids('Relevance', '  ')).toEqual(['a', 'z', 'b']);
    expect(items.map((item) => item.id)).toEqual(['z', 'a', 'b']);
  });
});
