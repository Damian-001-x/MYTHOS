import { describe, expect, it } from 'vitest';
import { createSampleWorkspace } from './archive';
import {
  assistantCollectionExcerpt,
  assistantConsistencyExcerpt,
  assistantContext,
  assistantEntryExcerpt,
  assistantGraphExcerpt,
  assistantPrompts,
} from './assistant-context';

describe('contextual assistant', () => {
  it('builds a bounded excerpt without unrelated fields, images, aliases or revision data', () => {
    const entry = createSampleWorkspace().entries[0];
    entry.title = 'A'.repeat(120);
    entry.summary = 'B'.repeat(500);
    entry.body = `${'C'.repeat(5000)}NOT INCLUDED`;
    entry.aliases = ['PRIVATE_ALIAS'];
    entry.fields = [{ label: 'PRIVATE_FIELD', value: 'PRIVATE_VALUE' }];
    entry.image = 'PRIVATE_IMAGE';
    const excerpt = assistantEntryExcerpt(entry);
    const context = assistantContext('Relationship Web', {
      kind: 'entry',
      label: 'Selected relationship-web entry',
      excerpt,
    });
    expect(context).toContain('MYTHOS area: Relationship Web');
    expect(context).toContain('Notes (first 5,000 characters):');
    expect(context).not.toContain('NOT INCLUDED');
    expect(context).not.toContain('PRIVATE_ALIAS');
    expect(context).not.toContain('PRIVATE_FIELD');
    expect(context).not.toContain('PRIVATE_IMAGE');
    expect(context.length).toBeLessThanOrEqual(6500);
  });

  it('includes only bounded, direct, filtered graph connections and omits other entries’ notes', () => {
    const workspace = createSampleWorkspace();
    const [entry, other, unrelated] = workspace.entries;
    entry.title = 'E'.repeat(120);
    entry.summary = 'S'.repeat(500);
    entry.body = 'N'.repeat(6000);
    other.title = 'O'.repeat(120);
    other.body = 'PRIVATE_OTHER_NOTES';
    unrelated.title = 'PRIVATE_UNRELATED_TITLE';
    const links = [
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `link-${index}`,
        sourceId: entry.id,
        targetId: other.id,
        type: 'L'.repeat(60),
      })),
      { id: 'unrelated', sourceId: other.id, targetId: unrelated.id, type: 'Unrelated' },
    ];
    const result = assistantGraphExcerpt(entry, links, workspace.entries);
    expect(result).toContain('Filtered direct connections:');
    expect(result).toContain('outgoing to');
    expect(result).toContain('additional connection(s) not included.');
    expect(result).not.toContain('PRIVATE_OTHER_NOTES');
    expect(result).not.toContain('PRIVATE_UNRELATED_TITLE');
    expect(
      assistantContext('Relationship Web', {
        kind: 'graph',
        label: 'Focused entry and filtered direct connections',
        excerpt: result,
      }).length,
    ).toBeLessThanOrEqual(6500);
  });

  it('limits collection context to its metadata and the first ten provided members', () => {
    const workspace = createSampleWorkspace();
    const collection = workspace.collections[0];
    const members = Array.from({ length: 12 }, (_, index) => ({
      ...workspace.entries[0],
      title: `Visible member ${index}`,
      body: `PRIVATE_MEMBER_BODY_${index}`,
    }));
    const archived = {
      ...workspace.entries[0],
      title: 'PRIVATE_ARCHIVED_MEMBER',
      archivedAt: new Date().toISOString(),
    };
    const result = assistantCollectionExcerpt(collection, [archived, ...members]);
    expect(result).toContain(`Collection: ${collection.name}`);
    expect(result).toContain('Visible member 0');
    expect(result).toContain('Visible member 9');
    expect(result).not.toContain('Visible member 10');
    expect(result).not.toContain('PRIVATE_ARCHIVED_MEMBER');
    expect(result).not.toContain('PRIVATE_MEMBER_BODY');
    expect(result).toContain('2 additional member(s) not included.');
    expect(
      assistantContext('Collections', { kind: 'collection', label: 'Collection', excerpt: result }).length,
    ).toBeLessThanOrEqual(6500);
  });

  it('builds an opt-in, bounded multi-entry review without unrelated notes, fields or connections', () => {
    const workspace = createSampleWorkspace();
    const selected = workspace.entries.slice(0, 4);
    for (const [index, entry] of selected.entries()) {
      entry.title = `Entry ${index} ${'T'.repeat(112)}`;
      entry.summary = `${'S'.repeat(300)}SUMMARY_OMITTED`;
      entry.body = `${'N'.repeat(600)}BODY_OMITTED`;
      entry.fields = [{ label: 'PRIVATE_FIELD', value: 'PRIVATE_VALUE' }];
      entry.aliases = ['PRIVATE_ALIAS'];
      entry.image = 'PRIVATE_IMAGE';
    }
    workspace.entries[4].title = 'PRIVATE_UNSELECTED_TITLE';
    const links = [
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `l-${index}`,
        sourceId: selected[0].id,
        targetId: selected[1].id,
        type: 'L'.repeat(60),
      })),
      {
        id: 'outside',
        sourceId: selected[0].id,
        targetId: workspace.entries[4].id,
        type: 'PRIVATE_OUTSIDE_LINK',
      },
    ];
    const summariesOnly = assistantConsistencyExcerpt(selected, links, false);
    expect(summariesOnly).toContain('Entry 1:');
    expect(summariesOnly).toContain('4 additional selected connection(s) not included.');
    for (const value of [
      'BODY_OMITTED',
      'PRIVATE_FIELD',
      'PRIVATE_ALIAS',
      'PRIVATE_IMAGE',
      'PRIVATE_UNSELECTED_TITLE',
      'PRIVATE_OUTSIDE_LINK',
      'Notes:',
    ])
      expect(summariesOnly).not.toContain(value);
    const withNotes = assistantConsistencyExcerpt(selected, links, true);
    expect(withNotes).toContain('Notes (first 600 characters):');
    expect(withNotes).not.toContain('BODY_OMITTED');
    expect(withNotes).not.toContain('SUMMARY_OMITTED');
    expect(withNotes.length).toBeLessThanOrEqual(6500);
    selected[1].archivedAt = new Date().toISOString();
    expect(assistantConsistencyExcerpt(selected, links, false)).not.toContain(selected[1].title);
  });

  it('indicates when no archive excerpt was chosen and handles an empty draft', () => {
    expect(assistantContext('Settings')).toEqual('MYTHOS area: Settings\nNo archive excerpt selected.');
    const entry = createSampleWorkspace().entries[0];
    expect(assistantEntryExcerpt({ ...entry, title: '', summary: '', body: '' })).toContain(
      'Title: (untitled)',
    );
    expect(assistantEntryExcerpt({ ...entry, title: '', summary: '', body: '' })).toContain('Notes:\n(none)');
  });

  it('offers local, area-specific starter questions without inserting archive content', () => {
    expect(assistantPrompts('timeline').map((prompt) => prompt.label)).toContain('Explore a timeline');
    expect(assistantPrompts('relationships').map((prompt) => prompt.label)).toContain('Explore connections');
    expect(assistantPrompts('welcome').map((prompt) => prompt.label)).toContain('Start a world');
    expect(assistantPrompts('recovery').map((prompt) => prompt.label)).toContain('Recovery safety');
    expect(assistantPrompts('shared').map((prompt) => prompt.label)).toContain('Reading questions');
    const prompts = assistantPrompts('overview', {
      kind: 'draft',
      label: 'PRIVATE_LABEL',
      excerpt: 'PRIVATE_LORE',
    });
    expect(prompts.map((prompt) => prompt.label)).toContain('Develop this draft');
    expect(JSON.stringify(prompts)).not.toContain('PRIVATE_LABEL');
    expect(JSON.stringify(prompts)).not.toContain('PRIVATE_LORE');
  });
});
