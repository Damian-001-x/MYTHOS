import { describe, expect, it } from 'vitest';
import { entryTypes } from './archive';
import { graphNodeLabel, graphNodeSymbol, makeGraphSvg } from './graph-image';

const nodes = [
  { id: 'one', title: 'First <script>alert(1)</script> & "quoted"\u0000', type: 'Character' as const },
  { id: 'two', title: 'Second realm', type: 'World' as const },
];
const links = [
  { id: 'link', sourceId: 'one', targetId: 'two', type: '<img onerror="bad">' },
  { id: 'not-shown', sourceId: 'one', targetId: 'three', type: 'hidden' },
];
const positions = new Map([
  ['one', { x: 450, y: 225 }],
  ['two', { x: 450, y: 70 }],
]);
const view = { x: 10, y: 20, width: 720, height: 360 };

describe('relationship graph image export', () => {
  it('produces a self-contained image of the visible nodes and links, with escaped user text', () => {
    const svg = makeGraphSvg({ universe: 'World & Lore', nodes, links, positions, focusId: 'one', view });
    expect(svg).toContain('viewBox="10 20 720 360"');
    expect(svg).toContain('World &amp; Lore · Relationship web');
    expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot;\ufffd');
    expect(svg).toContain('&lt;img onerror=&quot;bad&quot;&gt;');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('<img');
    expect(svg).not.toContain('href=');
    expect(svg).not.toContain('>hidden<');
    expect(svg.match(/<circle /g)).toHaveLength(2);
    expect(svg.match(/<line /g)).toHaveLength(1);
    expect(svg).toContain('<title>Second realm</title><desc>Entry type: World</desc>');
    expect(svg).toContain('not a complete backup');
    const custom = makeGraphSvg({
      universe: 'World',
      nodes: [{ ...nodes[0], type: 'Custom', customType: '<Keeper & scribe>' }],
      links: [],
      positions,
      focusId: 'one',
      view,
    });
    expect(custom).toContain('<desc>Entry type: &lt;Keeper &amp; scribe&gt;</desc>');
  });

  it('uses the same short labels and type symbols as the interactive diagram', () => {
    expect(graphNodeLabel('Small title')).toBe('Small title');
    expect(graphNodeLabel('A name that is definitely too long')).toBe('A name that is defini…');
    expect(graphNodeLabel('😀'.repeat(22))).toBe('😀'.repeat(22));
    expect(graphNodeLabel('😀'.repeat(24))).toBe(`${'😀'.repeat(21)}…`);
    expect(graphNodeSymbol('Character')).toBe('♙');
    expect(graphNodeSymbol('World')).toBe('◇');
    expect(graphNodeSymbol('Artifact')).toBe('✧');
    expect(graphNodeSymbol('Event')).toBe('◷');
    expect(graphNodeSymbol('Faction')).toBe('⚑');
    expect(new Set(entryTypes.map(graphNodeSymbol)).size).toBe(entryTypes.length);
  });

  it('rejects invalid viewports and missing or non-finite positions', () => {
    const options = { universe: 'World', nodes, links, positions, focusId: 'one', view };
    expect(() => makeGraphSvg({ ...options, view: { ...view, width: 0 } })).toThrow('Invalid graph');
    expect(() => makeGraphSvg({ ...options, view: { ...view, x: Number.NaN } })).toThrow('Invalid graph');
    expect(() => makeGraphSvg({ ...options, positions: new Map() })).toThrow('Invalid graph');
    expect(() =>
      makeGraphSvg({ ...options, positions: new Map([...positions, ['one', { x: Infinity, y: 0 }]]) }),
    ).toThrow('Invalid graph');
  });
});
