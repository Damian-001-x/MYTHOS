import { describe, expect, it } from 'vitest';
import { createSampleWorkspace, searchEntries, snapshotEntry, updateEntry } from './archive';
import { parseAdvancedSearch, searchArchiveQuery } from './advanced-search';

describe('advanced archive search', () => {
  it('preserves literal search unless the explicit question-mark-and-space prefix is used', () => {
    const workspace = createSampleWorkspace();
    for (const query of ['', 'Elowen', 'Astral Compass', '?literal', 'star keeper']) {
      expect(searchArchiveQuery(workspace.entries, workspace.relationships, query).entries).toEqual(
        searchEntries(workspace.entries, workspace.relationships, query),
      );
      expect(parseAdvancedSearch(query)).toEqual({ advanced: false });
    }
  });

  it('combines exact and partial conditions, excludes matches, and ignores archived results', () => {
    const workspace = createSampleWorkspace();
    const query = '? type:character tag:STARBOUND -status:Draft title:veyR has:image';
    expect(
      searchArchiveQuery(workspace.entries, workspace.relationships, query).entries.map((entry) => entry.id),
    ).toEqual(['el-01']);
    expect(
      searchArchiveQuery(
        workspace.entries,
        workspace.relationships,
        '? type:Character -has:links',
      ).entries.every(
        (entry) =>
          !workspace.relationships.some((link) => link.sourceId === entry.id || link.targetId === entry.id),
      ),
    ).toBe(true);
    workspace.entries.find((entry) => entry.id === 'el-01')!.archivedAt = new Date().toISOString();
    expect(searchArchiveQuery(workspace.entries, workspace.relationships, query).entries).toEqual([]);
  });

  it('matches a named detail and connected entry or relationship type without mixing fields', () => {
    const workspace = createSampleWorkspace();
    const elowen = workspace.entries.find((entry) => entry.id === 'el-01')!;
    elowen.fields = [
      { label: 'Birthplace', value: 'The Moon Haven' },
      { label: 'Role', value: 'Keeper' },
    ];
    elowen.aliases = ['Star Warden'];
    const query =
      '? field:"Birthplace=moon haven" linked:"Astral Compass" link:"Guardian of" alias:"star warden"';
    expect(
      searchArchiveQuery(workspace.entries, workspace.relationships, query).entries.map((entry) => entry.id),
    ).toEqual(['el-01']);
    expect(
      searchArchiveQuery(workspace.entries, workspace.relationships, '? field:"Role=moon haven"').entries,
    ).toEqual([]);
    expect(
      searchArchiveQuery(workspace.entries, workspace.relationships, '? linked:Elowen').entries.some(
        (entry) => entry.id === 'art-01',
      ),
    ).toBe(true);
  });

  it('recognizes optional properties and custom type names without changing the archive', () => {
    const workspace = createSampleWorkspace();
    const entry = workspace.entries[0];
    entry.fields = [{ label: 'Origin', value: 'Aether' }];
    entry.aliases = ['The Keeper'];
    workspace.entries[0] = updateEntry(entry, { ...snapshotEntry(entry), title: 'Elowen Veyr revised' });
    workspace.entries[1].type = 'Custom';
    workspace.entries[1].customType = 'Planar Gate';
    const before = structuredClone(workspace);
    expect(
      searchArchiveQuery(
        workspace.entries,
        workspace.relationships,
        '? has:details has:aliases has:revisions',
      ).entries.map((item) => item.id),
    ).toEqual(['el-01']);
    expect(
      searchArchiveQuery(workspace.entries, workspace.relationships, '? type:"planar gate"').entries.map(
        (item) => item.id,
      ),
    ).toEqual(['world-01']);
    expect(workspace).toEqual(before);
  });

  it('filters UTC creation and edit calendar days with inclusive, exclusive, exact, and excluded comparisons', () => {
    const workspace = createSampleWorkspace();
    const [first, second, third] = workspace.entries;
    first.createdAt = '2024-02-29T23:59:59.999Z';
    first.updatedAt = '2024-03-01T00:00:00.000Z';
    second.createdAt = '2024-03-01T00:00:00.000Z';
    second.updatedAt = '2024-03-02T23:59:59.999Z';
    third.createdAt = '2024-03-02T00:00:00.000Z';
    third.updatedAt = '2024-03-03T00:00:00.000Z';
    const before = structuredClone(workspace);
    const find = (query: string) =>
      searchArchiveQuery(workspace.entries, workspace.relationships, query).entries.map((entry) => entry.id);

    expect(find('? created:2024-02-29')).toEqual([first.id]);
    expect(find('? created:=2024-03-01')).toEqual([second.id]);
    expect(find('? created:>=2024-02-29 created:<=2024-03-01 updated:<2024-03-02')).toEqual([first.id]);
    expect(find('? created:>2024-02-29 created:<2024-03-03 -updated:>=2024-03-03')).toEqual([second.id]);
    expect(find('? updated:>=2024-03-03 updated:<=2024-03-03')).toEqual([third.id]);
    expect(workspace).toEqual(before);
  });

  it('filters collections, favorites, summaries, notes, and fictional timeline metadata without modifying data', () => {
    const workspace = createSampleWorkspace();
    const first = workspace.entries[0];
    const second = workspace.entries[1];
    first.favorite = true;
    first.summary = 'A crimson star';
    first.body = 'The SECRET manuscript';
    first.eventDate = '12 Frostfall';
    first.eventEndDate = '16 Frostfall';
    first.eventCalendar = 'The Northern Reckoning';
    first.eventEra = 'Silver Age';
    first.datePrecision = 'Range';
    second.favorite = false;
    workspace.collections = [
      { id: 'a', name: 'First Cycle', description: '', entryIds: [first.id] },
      { id: 'b', name: 'first cycle', description: '', entryIds: [second.id] },
    ];
    const before = structuredClone(workspace);
    const find = (query: string) =>
      searchArchiveQuery(
        workspace.entries,
        workspace.relationships,
        query,
        workspace.collections,
      ).entries.map((entry) => entry.id);
    expect(find('? collection:"FIRST cycle" favorite:true summary:crimson notes:secret')).toEqual([first.id]);
    expect(find('? collection:"first cycle" favorite:false')).toContain(second.id);
    expect(find('? has:collection -favorite:false')).toEqual([first.id]);
    expect(find('? calendar:northern era:silver eventdate:"16 frostfall" precision:range')).toEqual([
      first.id,
    ]);
    expect(find('? -has:collection')).not.toContain(first.id);
    expect(find('? collection:missing')).toEqual([]);
    expect(workspace).toEqual(before);
  });

  it('reports malformed or unsupported conditions rather than silently broadening results', () => {
    const workspace = createSampleWorkspace();
    for (const query of [
      '? ',
      '? tag:',
      '? field:Birthplace',
      '? field:=value',
      '? field:Name=',
      '? unknown:value',
      '? has:secret',
      '? favorite:maybe',
      '? precision:invented',
      '? title:"unclosed',
      '? created:2023-02-29',
      '? created:2024-13-01',
      '? created:2024-2-01',
      '? updated:>=2024-04-31',
      '? updated:>=',
      '? updated:=>2024-01-01',
      '? created:2024-01-01T12:00:00Z',
      `? ${Array(17).fill('tag:x').join(' ')}`,
      `? title:${'x'.repeat(201)}`,
    ]) {
      const result = searchArchiveQuery(workspace.entries, workspace.relationships, query);
      expect(result.error, query).toBeTruthy();
      expect(result.entries, query).toEqual([]);
    }
  });

  it('supports quoted values with escaped quotes and backslashes', () => {
    const workspace = createSampleWorkspace();
    workspace.entries[0].fields = [{ label: 'Motto', value: 'Say "hello" \\ again' }];
    const query = '? field:"Motto=\\"hello\\" \\\\ again"';
    expect(
      searchArchiveQuery(workspace.entries, workspace.relationships, query).entries.map((entry) => entry.id),
    ).toEqual(['el-01']);
  });
});
