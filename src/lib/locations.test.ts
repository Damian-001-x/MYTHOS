import { describe, expect, it } from 'vitest';
import { addRelationship, createSampleWorkspace, workspaceSchema } from './archive';
import { buildLocationHierarchy, locationParentLinks, validateLocationParent } from './locations';

function archiveWithThreeLocations() {
  const workspace = createSampleWorkspace();
  const world = workspace.entries.find((entry) => entry.id === 'world-01')!;
  workspace.entries.push({ ...world, id: 'world-03', title: 'The Watchtower', revisions: [] });
  return workspace;
}

describe('optional location hierarchy', () => {
  it('uses ordinary connections that survive validated JSON round trips', () => {
    const workspace = archiveWithThreeLocations();
    expect(validateLocationParent(workspace, 'world-02', 'world-01')).toBeNull();
    const connected = addRelationship(workspace, 'world-02', 'world-01', 'part of');
    const restored = workspaceSchema.parse(JSON.parse(JSON.stringify(connected)));
    expect(locationParentLinks(restored)).toMatchObject([
      { sourceId: 'world-02', targetId: 'world-01', type: 'part of' },
    ]);
    const hierarchy = buildLocationHierarchy(restored);
    const child = hierarchy.rows.find((row) => row.entry.id === 'world-02')!;
    expect(child.depth).toBe(1);
    expect(child.parents.map((parent) => parent.id)).toEqual(['world-01']);
    expect(hierarchy.cycle).toBe(false);
    expect(hierarchy.multipleParents).toBe(false);
  });

  it('rejects invalid locations, second parents, and cycles without changing the archive', () => {
    let workspace = archiveWithThreeLocations();
    expect(validateLocationParent(workspace, 'world-01', 'world-01')).toMatch(/own parent/);
    expect(validateLocationParent(workspace, 'el-01', 'world-01')).toMatch(/available locations/);
    workspace = addRelationship(workspace, 'world-02', 'world-01', 'part of');
    workspace = addRelationship(workspace, 'world-03', 'world-02', 'part of');
    const before = JSON.stringify(workspace);
    expect(validateLocationParent(workspace, 'world-02', 'world-01')).toMatch(/already connected/);
    expect(validateLocationParent(workspace, 'world-02', 'world-03')).toMatch(/already has a parent/);
    expect(validateLocationParent(workspace, 'world-01', 'world-03')).toMatch(/cycle/);
    expect(JSON.stringify(workspace)).toBe(before);
  });

  it('retains archived parents and includes them in validation', () => {
    let workspace = archiveWithThreeLocations();
    workspace = addRelationship(workspace, 'world-02', 'world-01', 'part of');
    workspace.entries.find((entry) => entry.id === 'world-01')!.archivedAt = '2026-01-01T00:00:00.000Z';
    expect(validateLocationParent(workspace, 'world-02', 'world-03')).toMatch(/archived parent/);
    expect(validateLocationParent(workspace, 'world-03', 'world-01')).toMatch(/available locations/);
    const row = buildLocationHierarchy(workspace).rows.find((item) => item.entry.id === 'world-02')!;
    expect(row.depth).toBe(0);
    expect(row.parents[0].id).toBe('world-01');
    expect(row.parents[0].archivedAt).not.toBeNull();
    expect(locationParentLinks(workspace)).toHaveLength(1);
  });

  it('detects a proposed cycle through an archived location', () => {
    let workspace = archiveWithThreeLocations();
    workspace = addRelationship(workspace, 'world-01', 'world-03', 'part of');
    workspace = addRelationship(workspace, 'world-03', 'world-02', 'part of');
    workspace.entries.find((entry) => entry.id === 'world-03')!.archivedAt = '2026-01-01T00:00:00.000Z';
    expect(validateLocationParent(workspace, 'world-02', 'world-01')).toMatch(/cycle/);
  });

  it('shows each location once and flags pre-existing cycles and multiple parents', () => {
    const workspace = archiveWithThreeLocations();
    workspace.relationships.push(
      { id: 'parent-1', sourceId: 'world-01', targetId: 'world-02', type: 'part of' },
      { id: 'parent-2', sourceId: 'world-02', targetId: 'world-01', type: 'Part Of' },
      { id: 'parent-3', sourceId: 'world-02', targetId: 'world-03', type: 'part of' },
      { id: 'not-a-location', sourceId: 'el-01', targetId: 'world-01', type: 'part of' },
    );
    const hierarchy = buildLocationHierarchy(workspace);
    expect(hierarchy.cycle).toBe(true);
    expect(hierarchy.multipleParents).toBe(true);
    expect(hierarchy.rows).toHaveLength(3);
    expect(new Set(hierarchy.rows.map((row) => row.entry.id)).size).toBe(3);
    expect(
      hierarchy.rows
        .find((row) => row.entry.id === 'world-02')!
        .parents.map((entry) => entry.id)
        .sort(),
    ).toEqual(['world-01', 'world-03']);
    expect(locationParentLinks(workspace)).toHaveLength(3);
  });

  it('handles a deep hierarchy without recursive traversal', () => {
    const workspace = createSampleWorkspace();
    const template = workspace.entries.find((entry) => entry.id === 'world-01')!;
    workspace.entries = Array.from({ length: 1500 }, (_, index) => ({
      ...template,
      id: `location-${index}`,
      title: `Location ${index}`,
      revisions: [],
    }));
    workspace.relationships = Array.from({ length: 1499 }, (_, index) => ({
      id: `parent-${index}`,
      sourceId: `location-${index + 1}`,
      targetId: `location-${index}`,
      type: 'part of',
    }));
    workspace.collections = [];
    const hierarchy = buildLocationHierarchy(workspace);
    expect(hierarchy.rows).toHaveLength(1500);
    expect(hierarchy.rows[1499].depth).toBe(1499);
    expect(hierarchy.cycle).toBe(false);
    expect(validateLocationParent(workspace, 'location-0', 'location-1499')).toMatch(/cycle/);
  });
});
