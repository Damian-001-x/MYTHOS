import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  addRelationship,
  comparableWorkspace,
  createSampleWorkspace,
  makeMarkdown,
  restoreRevision,
  searchEntries,
  snapshotEntry,
  updateEntry,
  workspaceLimits,
  workspaceSchema,
} from './archive';

describe('archive model', () => {
  it('ships a valid, connected sample archive', () => {
    const workspace = createSampleWorkspace();
    expect(workspaceSchema.safeParse(workspace).success).toBe(true);
    expect(workspace.relationships.length).toBeGreaterThan(0);
  });
  it('finds entries by related name and tags, without archived entries', () => {
    const workspace = createSampleWorkspace();
    expect(
      searchEntries(workspace.entries, workspace.relationships, 'Astral Compass').map((entry) => entry.title),
    ).toContain('Elowen Veyr');
    workspace.entries[0].archivedAt = new Date().toISOString();
    expect(searchEntries(workspace.entries, workspace.relationships, 'Elowen')).not.toContain(
      workspace.entries[0],
    );
  });
  it('snapshots changes and restores without erasing history', () => {
    const original = createSampleWorkspace().entries[0];
    const changed = updateEntry(original, { ...snapshotEntry(original), title: 'New title' });
    expect(changed.revisions[0].snapshot.title).toBe(original.title);
    const restored = restoreRevision(changed, changed.revisions[0].id);
    expect(restored.title).toBe(original.title);
    expect(restored.revisions[0].snapshot.title).toBe('New title');
  });
  it('prevents duplicate and self relationships', () => {
    const workspace = createSampleWorkspace();
    expect(addRelationship(workspace, 'el-01', 'art-01', 'Guardian of')).toBe(workspace);
    expect(addRelationship(workspace, 'el-01', 'el-01', 'knows')).toBe(workspace);
    expect(addRelationship(workspace, 'el-01', 'world-01', 'lives in').relationships).toHaveLength(
      workspace.relationships.length + 1,
    );
  });
  it('retains the most recent revisions without exceeding the backup limit', () => {
    let entry = createSampleWorkspace().entries[0];
    for (let index = 0; index < 45; index++)
      entry = updateEntry(entry, { ...snapshotEntry(entry), title: `Version ${index}` });
    expect(entry.revisions).toHaveLength(workspaceLimits.revisions);
    expect(entry.revisions[0].snapshot.title).toBe('Version 43');
    expect(entry.revisions.at(-1)?.snapshot.title).toBe('Version 4');
  });
  it('does not add connections beyond the backup format limit', () => {
    const workspace = createSampleWorkspace();
    workspace.relationships = Array.from({ length: workspaceLimits.relationships }, (_, index) => ({
      id: `limit-${index}`,
      sourceId: 'el-01',
      targetId: 'world-01',
      type: `connection ${index}`,
    }));
    expect(workspaceSchema.safeParse(workspace).success).toBe(true);
    expect(addRelationship(workspace, 'el-01', 'world-01', 'another connection')).toBe(workspace);
  });
  it('upgrades version-one archives without losing content and rejects future versions', () => {
    const old = JSON.parse(JSON.stringify(createSampleWorkspace()));
    old.schemaVersion = 1;
    delete old.savedViews;
    for (const entry of old.entries) {
      for (const key of [
        'customType',
        'aliases',
        'fields',
        'eventEndDate',
        'datePrecision',
        'eventCalendar',
        'eventEra',
      ])
        delete entry[key];
    }
    const upgraded = workspaceSchema.parse(old);
    expect(upgraded.schemaVersion).toBe(3);
    expect(upgraded.savedViews).toEqual([]);
    expect(upgraded.entries[0].title).toBe(old.entries[0].title);
    expect(upgraded.entries[0].aliases).toEqual([]);
    expect(upgraded.entries[0].datePrecision).toBe('Unspecified');
    expect(workspaceSchema.parse({ ...old, schemaVersion: 2 }).savedViews).toEqual([]);
    expect(workspaceSchema.safeParse({ ...old, schemaVersion: 3 }).success).toBe(false);
    expect(workspaceSchema.safeParse({ ...old, schemaVersion: 4 }).success).toBe(false);
  });
  it('only treats an explicit empty visual-view list as equivalent to v3 for comparison', () => {
    const original = createSampleWorkspace();
    const empty = workspaceSchema.parse({ ...original, schemaVersion: 4, visualViews: [] });
    expect(comparableWorkspace(empty)).toEqual(original);
    const view = {
      id: 'timeline',
      name: 'A view',
      kind: 'timeline',
      direction: 'Chronological',
      era: '',
      calendar: '',
      tag: '',
      relatedId: '',
    };
    const populated = workspaceSchema.parse({ ...original, schemaVersion: 4, visualViews: [view] });
    expect(comparableWorkspace(populated).schemaVersion).toBe(4);
    expect(workspaceSchema.safeParse({ ...original, schemaVersion: 3, visualViews: [view] }).success).toBe(
      false,
    );
    expect(workspaceSchema.safeParse({ ...original, schemaVersion: 5, visualViews: [] }).success).toBe(false);
    const brokenRelations = {
      ...populated,
      relationships: [{ id: 'bad', sourceId: 'missing', targetId: 'el-01', type: 'knows' }],
    };
    expect(workspaceSchema.safeParse(brokenRelations).success).toBe(false);
  });
  it('preserves independent custom type templates and only normalizes empty lists for comparison', () => {
    const original = createSampleWorkspace();
    const definition = { id: 'vehicle', name: 'Vehicle', icon: 'compass', fields: ['Crew', 'Range'] };
    const view = {
      id: 'timeline',
      name: 'A view',
      kind: 'timeline',
      direction: 'Chronological',
      era: '',
      calendar: '',
      tag: '',
      relatedId: '',
    };
    const full = workspaceSchema.parse({
      ...original,
      schemaVersion: 5,
      visualViews: [view],
      customTypeDefinitions: [definition],
    });
    expect(full.schemaVersion).toBe(5);
    if (full.schemaVersion !== 5) throw new Error('Expected a version-five archive');
    expect(full.customTypeDefinitions).toEqual([definition]);
    expect(comparableWorkspace(full)).toEqual(full);
    const empty = workspaceSchema.parse({ ...full, visualViews: [], customTypeDefinitions: [] });
    expect(comparableWorkspace(empty)).toEqual(original);
    expect(empty).toMatchObject({ schemaVersion: 5, visualViews: [], customTypeDefinitions: [] });
    const viewsOnly = workspaceSchema.parse({ ...full, customTypeDefinitions: [] });
    expect(comparableWorkspace(viewsOnly)).toEqual(
      workspaceSchema.parse({
        ...original,
        schemaVersion: 4,
        visualViews: [view],
      }),
    );
    expect(
      workspaceSchema.safeParse({ ...original, schemaVersion: 3, customTypeDefinitions: [definition] })
        .success,
    ).toBe(false);
    expect(
      workspaceSchema.safeParse({
        ...original,
        schemaVersion: 4,
        visualViews: [],
        customTypeDefinitions: [definition],
      }).success,
    ).toBe(false);
    expect(
      workspaceSchema.safeParse({ ...full, customTypeDefinitions: [definition, definition] }).success,
    ).toBe(false);
    expect(
      workspaceSchema.safeParse({
        ...full,
        customTypeDefinitions: [{ ...definition, fields: ['Crew\nRange'] }],
      }).success,
    ).toBe(false);
    expect(
      workspaceSchema.safeParse({
        ...full,
        customTypeDefinitions: [{ ...definition, fields: ['😀'.repeat(31)] }],
      }).success,
    ).toBe(false);
    expect(
      workspaceSchema.safeParse({ ...full, customTypeDefinitions: [{ ...definition, icon: 'future' }] })
        .success,
    ).toBe(false);
  });
  it('validates saved views in complete version-three backups', () => {
    const workspace = createSampleWorkspace();
    workspace.savedViews = [
      {
        id: 'view-1',
        name: 'Starbound people',
        page: 'all',
        query: 'star',
        filterType: 'Character',
        status: 'Canon',
        tag: 'Starbound',
        favoritesOnly: true,
        sort: 'Name A–Z',
        layout: 'list',
      },
    ];
    const restored = workspaceSchema.parse(JSON.parse(JSON.stringify(workspace)));
    expect(restored.savedViews).toEqual(workspace.savedViews);
    // A v2 reader strips unknown properties, so it must reject v3 instead.
    const legacyVersionCheck = z.object({ schemaVersion: z.literal(2) });
    expect(legacyVersionCheck.safeParse(restored).success).toBe(false);
    expect(legacyVersionCheck.parse({ ...restored, schemaVersion: 2 })).not.toHaveProperty('savedViews');
    expect(workspaceSchema.parse({ ...workspace, schemaVersion: 2 }).savedViews).toEqual(
      workspace.savedViews,
    );
    const duplicate = structuredClone(workspace);
    duplicate.savedViews.push({ ...duplicate.savedViews[0] });
    expect(workspaceSchema.safeParse(duplicate).success).toBe(false);
    const invalid = structuredClone(workspace);
    invalid.savedViews[0].query = 'x'.repeat(501);
    expect(workspaceSchema.safeParse(invalid).success).toBe(false);
    const impossibleFilter = structuredClone(workspace);
    impossibleFilter.savedViews[0].page = 'worlds';
    expect(workspaceSchema.safeParse(impossibleFilter).success).toBe(false);
    const unknownField = { ...workspace.savedViews[0], futureSetting: true };
    expect(workspaceSchema.safeParse({ ...workspace, savedViews: [unknownField] }).success).toBe(false);
    const tooMany = structuredClone(workspace);
    tooMany.savedViews = Array.from({ length: workspaceLimits.savedViews + 1 }, (_, index) => ({
      ...workspace.savedViews[0],
      id: `view-${index}`,
    }));
    expect(workspaceSchema.safeParse(tooMany).success).toBe(false);
  });
  it('searches and exports aliases and structured fields', () => {
    const workspace = createSampleWorkspace();
    workspace.entries[0].aliases = ['Star Warden'];
    workspace.entries[0].fields = [{ label: 'Birthplace', value: 'Moonhaven' }];
    expect(searchEntries(workspace.entries, workspace.relationships, 'star warden')).toContain(
      workspace.entries[0],
    );
    expect(searchEntries(workspace.entries, workspace.relationships, 'moonhaven')).toContain(
      workspace.entries[0],
    );
    expect(makeMarkdown(workspace)).toContain('**Birthplace:** Moonhaven');
    expect(snapshotEntry(workspace.entries[0]).aliases).toEqual(['Star Warden']);
  });
  it('rejects broken backups and exports useful markdown', () => {
    const workspace = createSampleWorkspace();
    workspace.relationships[0].targetId = 'missing';
    expect(workspaceSchema.safeParse(workspace).success).toBe(false);
    const unsafeImage = createSampleWorkspace();
    unsafeImage.entries[0].image = 'javascript:alert(1)';
    expect(workspaceSchema.safeParse(unsafeImage).success).toBe(false);
    expect(makeMarkdown(createSampleWorkspace())).toContain('### Elowen Veyr');
  });
});
