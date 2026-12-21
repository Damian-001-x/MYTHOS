import { describe, expect, it } from 'vitest';
import { createSampleWorkspace, workspaceSchema } from './archive';
import { editRelationship } from './relationship-edit';

function withLocations() {
  const workspace = createSampleWorkspace();
  const world = workspace.entries.find((entry) => entry.id === 'world-01')!;
  workspace.entries.push({ ...world, id: 'world-03', title: 'The Watchtower', revisions: [] });
  return workspace;
}

describe('editing directional relationships', () => {
  it('retargets, renames and reverses one link without replacing IDs or entries', () => {
    const workspace = createSampleWorkspace();
    const before = structuredClone(workspace);
    const result = editRelationship(workspace, 'rel-01', {
      sourceId: 'el-01',
      targetId: 'world-01',
      type: '  guides  ',
    });
    expect(result.error).toBeNull();
    expect(result.changed).toBe(true);
    expect(workspace).toEqual(before);
    expect(result.workspace.entries).toEqual(before.entries);
    expect(result.workspace.relationships[0]).toEqual({
      id: 'rel-01',
      sourceId: 'el-01',
      targetId: 'world-01',
      type: 'guides',
    });
    expect(result.workspace.relationships.slice(1)).toEqual(before.relationships.slice(1));
    expect(workspaceSchema.parse(JSON.parse(JSON.stringify(result.workspace)))).toEqual(result.workspace);
    const reversed = editRelationship(result.workspace, 'rel-01', {
      sourceId: 'world-01',
      targetId: 'el-01',
      type: 'guides',
    });
    expect(reversed.error).toBeNull();
    expect(reversed.workspace.relationships[0]).toMatchObject({ id: 'rel-01', sourceId: 'world-01' });
    const unchanged = editRelationship(reversed.workspace, 'rel-01', {
      sourceId: 'world-01',
      targetId: 'el-01',
      type: ' guides ',
    });
    expect(unchanged).toEqual({ workspace: reversed.workspace, error: null, changed: false });
    expect(unchanged.workspace).toBe(reversed.workspace);
  });

  it('rejects self links, missing entries, invalid types and case-insensitive directional duplicates', () => {
    const workspace = createSampleWorkspace();
    const original = structuredClone(workspace);
    for (const [changes, message] of [
      [{ sourceId: 'el-01', targetId: 'el-01', type: 'knows' }, /different entries/],
      [{ sourceId: 'el-01', targetId: 'missing', type: 'knows' }, /existing entries/],
      [{ sourceId: 'el-01', targetId: 'art-01', type: '  ' }, /1 and 60/],
      [{ sourceId: 'el-01', targetId: 'art-01', type: 'x'.repeat(61) }, /1 and 60/],
      [{ sourceId: 'el-01', targetId: 'fac-01', type: ' MEMBER OF ' }, /already have/],
    ] as const) {
      const result = editRelationship(workspace, 'rel-01', changes);
      expect(result.error).toMatch(message);
      expect(result.changed).toBe(false);
      expect(result.workspace).toBe(workspace);
    }
    expect(editRelationship(workspace, 'missing', workspace.relationships[0]).error).toMatch(/missing/);
    const ambiguous = structuredClone(workspace);
    ambiguous.relationships.push({ ...ambiguous.relationships[0] });
    expect(editRelationship(ambiguous, 'rel-01', ambiguous.relationships[0]).error).toMatch(/ambiguous/);
    expect(workspace).toEqual(original);
  });

  it('keeps an existing archived endpoint but does not introduce or reverse one', () => {
    const workspace = createSampleWorkspace();
    workspace.entries.find((entry) => entry.id === 'art-01')!.archivedAt = '2026-01-01T00:00:00.000Z';
    workspace.entries.find((entry) => entry.id === 'world-01')!.archivedAt = '2026-01-01T00:00:00.000Z';
    const retained = editRelationship(workspace, 'rel-01', {
      sourceId: 'el-01',
      targetId: 'art-01',
      type: 'once guarded',
    });
    expect(retained.error).toBeNull();
    const repaired = editRelationship(workspace, 'rel-01', {
      sourceId: 'el-01',
      targetId: 'fac-01',
      type: 'once guarded',
    });
    expect(repaired.error).toBeNull();
    expect(repaired.workspace.entries.find((entry) => entry.id === 'art-01')!.archivedAt).toBeTruthy();
    expect(
      editRelationship(workspace, 'rel-01', {
        sourceId: 'art-01',
        targetId: 'el-01',
        type: 'once guarded',
      }).error,
    ).toMatch(/Restore an archived entry/);
    expect(
      editRelationship(workspace, 'rel-01', {
        sourceId: 'el-01',
        targetId: 'world-01',
        type: 'once guarded',
      }).error,
    ).toMatch(/Restore an archived entry/);
  });

  it('validates new location parents after excluding the edited connection', () => {
    const workspace = withLocations();
    workspace.relationships.push(
      { id: 'parent', sourceId: 'world-02', targetId: 'world-01', type: 'part of' },
      { id: 'other', sourceId: 'world-02', targetId: 'world-03', type: 'near' },
      { id: 'descendant', sourceId: 'world-03', targetId: 'world-02', type: 'part of' },
    );
    const duplicateParent = editRelationship(workspace, 'other', {
      sourceId: 'world-02',
      targetId: 'world-03',
      type: 'part of',
    });
    expect(duplicateParent.error).toMatch(/already has a parent/);
    const cycle = editRelationship(workspace, 'parent', {
      sourceId: 'world-02',
      targetId: 'world-03',
      type: 'part of',
    });
    expect(cycle.error).toMatch(/cycle/);
    expect(cycle.workspace).toBe(workspace);

    const noDescendant = {
      ...workspace,
      relationships: workspace.relationships.filter((relationship) => relationship.id !== 'descendant'),
    };
    const moved = editRelationship(noDescendant, 'parent', {
      sourceId: 'world-02',
      targetId: 'world-03',
      type: 'part of',
    });
    expect(moved.error).toBeNull();
    expect(moved.workspace.relationships.find((relationship) => relationship.id === 'parent')?.targetId).toBe(
      'world-03',
    );
  });

  it('retains existing invalid or archived hierarchy edges when their endpoints are unchanged', () => {
    const workspace = withLocations();
    workspace.relationships.push(
      { id: 'parent', sourceId: 'world-02', targetId: 'world-01', type: 'part of' },
      { id: 'cycle', sourceId: 'world-01', targetId: 'world-02', type: 'part of' },
    );
    workspace.entries.find((entry) => entry.id === 'world-01')!.archivedAt = '2026-01-01T00:00:00.000Z';
    const retained = editRelationship(workspace, 'parent', {
      sourceId: 'world-02',
      targetId: 'world-01',
      type: 'PART OF',
    });
    expect(retained.error).toBeNull();
    expect(retained.workspace.relationships.find((relationship) => relationship.id === 'cycle')).toEqual(
      workspace.relationships.find((relationship) => relationship.id === 'cycle'),
    );
    expect(retained.workspace.entries).toEqual(workspace.entries);
  });
});
