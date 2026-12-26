import { describe, expect, it } from 'vitest';
import {
  DETAIL_FIELD_LIMIT,
  createSampleWorkspace,
  entryTypes,
  snapshotEntry,
  workspaceSchema,
} from './archive';
import { detailTemplateGroups, suggestDetails } from './detail-templates';

describe('optional detail prompts', () => {
  it('provides valid, distinct labels for the built-in entry types', () => {
    for (const type of entryTypes) {
      const groups = detailTemplateGroups[type];
      if (type === 'Custom') {
        expect(groups).toEqual([]);
        continue;
      }
      expect(groups.length).toBeGreaterThan(0);
      expect(new Set(groups.map((group) => group.name.toLocaleLowerCase())).size).toBe(groups.length);
      for (const group of groups) {
        expect(group.labels.length).toBeGreaterThan(0);
        expect(group.labels.length).toBeLessThanOrEqual(DETAIL_FIELD_LIMIT);
        const normalized = group.labels.map((label) => label.trim().toLocaleLowerCase());
        expect(new Set(normalized).size).toBe(group.labels.length);
        for (const label of group.labels) expect(label.trim().length).toBeGreaterThan(0);
        for (const label of group.labels) expect(label.length).toBeLessThanOrEqual(60);
      }
    }
  });

  it('adds only missing names without modifying values or the source array', () => {
    const fields = [
      { label: '  TITLES ', value: 'A cherished title' },
      { label: 'Age', value: 'Unknown' },
      { label: '', value: '' },
    ];
    const before = structuredClone(fields);
    const result = suggestDetails(fields, ['Titles', 'Age', 'Species', 'species', ' Origin ', '']);
    expect(result).toEqual({
      status: 'added',
      count: 2,
      fields: [...before, { label: 'Species', value: '' }, { label: 'Origin', value: '' }],
    });
    expect(fields).toEqual(before);
    expect(suggestDetails(fields, ['titles', 'AGE'])).toEqual({ status: 'present' });
  });

  it('refuses a group atomically when it would exceed the archive limit', () => {
    const fields = Array.from({ length: DETAIL_FIELD_LIMIT - 1 }, (_, index) => ({
      label: `Detail ${index}`,
      value: `Keep ${index}`,
    }));
    const before = structuredClone(fields);
    expect(suggestDetails(fields, ['First new field', 'Second new field'])).toEqual({
      status: 'limit',
      needed: 2,
      available: 1,
    });
    expect(fields).toEqual(before);
    const one = suggestDetails(fields, ['One new field']);
    expect(one.status).toBe('added');
    if (one.status !== 'added') throw new Error('Expected one field to fit');
    expect(one.fields).toHaveLength(DETAIL_FIELD_LIMIT);
  });

  it('keeps added prompts in the existing version-three archive and snapshot format', () => {
    const workspace = createSampleWorkspace();
    const entry = workspace.entries[0];
    const result = suggestDetails(entry.fields, detailTemplateGroups.Character[0].labels);
    expect(result.status).toBe('added');
    if (result.status !== 'added') throw new Error('Expected fields to be added');
    entry.fields = result.fields;
    const parsed = workspaceSchema.parse(JSON.parse(JSON.stringify(workspace)));
    expect(parsed.schemaVersion).toBe(3);
    expect(snapshotEntry(parsed.entries[0]).fields).toEqual(result.fields);
  });
});
