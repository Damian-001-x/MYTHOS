import type { Entry, EntryType, Relationship } from './archive';

type Point = { x: number; y: number };
type ViewBox = Point & { width: number; height: number };
type GraphNode = Pick<Entry, 'id' | 'title' | 'type'> & Partial<Pick<Entry, 'customType'>>;

export function graphNodeLabel(title: string): string {
  // Count code points rather than UTF-16 units so a truncated label cannot
  // split an emoji or another supplementary-plane character in half.
  const characters = Array.from(title);
  return characters.length > 23 ? `${characters.slice(0, 21).join('')}…` : title;
}

const nodeSymbols: Record<EntryType, string> = {
  Character: '♙',
  World: '◇',
  Faction: '⚑',
  Ability: '↯',
  Artifact: '✧',
  Lore: '▤',
  Event: '◷',
  Species: '♧',
  Custom: '✦',
};

export function graphNodeSymbol(type: EntryType): string {
  return nodeSymbols[type];
}

/** Escape text and strip code points that cannot appear in XML 1.0. */
function xmlText(value: string): string {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0)!;
    const valid =
      code === 9 ||
      code === 10 ||
      code === 13 ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff);
    if (!valid) return '\ufffd';
    return (
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' } as Record<string, string>)[
        character
      ] ?? character
    );
  }).join('');
}

/** A standalone, script-free image of the currently displayed graph, not an archive backup. */
export function makeGraphSvg({
  universe,
  nodes,
  links,
  positions,
  focusId,
  view,
}: {
  universe: string;
  nodes: readonly GraphNode[];
  links: readonly Relationship[];
  positions: ReadonlyMap<string, Point>;
  focusId: string;
  view: ViewBox;
}): string {
  if (
    ![view.x, view.y, view.width, view.height].every(Number.isFinite) ||
    view.width <= 0 ||
    view.height <= 0 ||
    nodes.some((node) => {
      const point = positions.get(node.id);
      return !point || !Number.isFinite(point.x) || !Number.isFinite(point.y);
    })
  ) {
    throw new Error('Invalid graph coordinates.');
  }
  const visibleIds = new Set(nodes.map((node) => node.id));
  const focus = nodes.find((node) => node.id === focusId);
  const lines = links
    .filter((link) => visibleIds.has(link.sourceId) && visibleIds.has(link.targetId))
    .map((link) => {
      const from = positions.get(link.sourceId)!;
      const to = positions.get(link.targetId)!;
      const focused = link.sourceId === focusId || link.targetId === focusId;
      const label = focused
        ? `<text x="${(from.x + to.x) / 2}" y="${(from.y + to.y) / 2 - 7}" class="edge-label" text-anchor="middle">${xmlText(link.type)}</text>`
        : '';
      return `<g><line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" class="${focused ? 'edge-focused' : 'edge'}"/>${label}</g>`;
    })
    .join('\n');
  const circles = nodes
    .map((node) => {
      const position = positions.get(node.id)!;
      const selected = node.id === focusId;
      const typeName = node.type === 'Custom' && node.customType ? node.customType : node.type;
      return `<g><title>${xmlText(node.title)}</title><desc>Entry type: ${xmlText(typeName)}</desc><circle cx="${position.x}" cy="${position.y}" r="${selected ? 31 : 23}" class="${selected ? 'node-focused' : 'node'}"/><text x="${position.x}" y="${position.y + 5}" class="node-symbol" text-anchor="middle">${graphNodeSymbol(node.type)}</text><text x="${position.x}" y="${position.y + (selected ? 49 : 41)}" class="node-label" text-anchor="middle">${xmlText(graphNodeLabel(node.title))}</text></g>`;
    })
    .join('\n');
  const description = `A static view of up to ${nodes.length} diagram entries${focus ? `, focused on ${focus.title}` : ''}. This image may include node names outside the current zoom. It is not a complete backup.`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="900" height="450" viewBox="${view.x} ${view.y} ${view.width} ${view.height}" role="img" aria-labelledby="graph-title graph-description">
<title id="graph-title">${xmlText(universe)} · Relationship web</title>
<desc id="graph-description">${xmlText(description)}</desc>
<style>
  .edge { stroke: #746958; stroke-width: 1; }
  .edge-focused { stroke: #d6b987; stroke-width: 1.4; }
  .edge-label { fill: #ead4b0; font: 11px sans-serif; paint-order: stroke; stroke: #181b22; stroke-width: 4px; stroke-linejoin: round; }
  .node { fill: #29262a; stroke: #bca787; stroke-width: 1; }
  .node-focused { fill: #443729; stroke: #e2c99c; stroke-width: 1.6; }
  .node-symbol { fill: #f0d9b6; font: 18px Georgia, serif; }
  .node-label { fill: #f0ece6; font: 11px sans-serif; paint-order: stroke; stroke: #181b22; stroke-width: 4px; stroke-linejoin: round; }
</style>
<rect x="${view.x}" y="${view.y}" width="${view.width}" height="${view.height}" fill="#181b22"/>
${lines}
${circles}
</svg>`;
}
