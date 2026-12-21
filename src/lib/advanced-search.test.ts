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
      '? title:"unclosed',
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
