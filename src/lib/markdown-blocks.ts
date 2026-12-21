import type { Blockquote, Paragraph, Root } from 'mdast';
import { visit } from 'unist-util-visit';

const blockLabels = {
  NOTE: 'Note',
  TIP: 'Tip',
  IMPORTANT: 'Important',
  WARNING: 'Warning',
  CAUTION: 'Caution',
  SPOILER: 'Spoiler',
} as const;
type BlockKind = keyof typeof blockLabels;

/**
 * Render a deliberately small, Markdown-only extension. A marker must be the
 * first complete line of a blockquote. The source remains plain Markdown, and
 * unrecognized or inline markers remain ordinary visible text.
 */
export function remarkMythosBlocks() {
  return (tree: Root, file: { toString(): string }) => {
    const source = file.toString();
    visit(tree, 'blockquote', (block: Blockquote) => {
      const first = block.children[0];
      if (!first || first.type !== 'paragraph') return;
      const text = first.children[0];
      if (!text || text.type !== 'text') return;
      const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SPOILER)\](?:[ \t]*\r?\n|[ \t]*$)/i.exec(
        text.value,
      );
      if (!match) return;
      // Escaped brackets and character references become plain text in mdast.
      // Check the original source so they stay ordinary quotations.
      const offset = text.position?.start.offset;
      if (offset === undefined || !source.startsWith(`[!${match[1]}]`, offset)) return;
      const consumedNewline = match[0].endsWith('\n');
      // A text node can end before inline formatting on the same line. In that
      // case, this is ordinary quoted text, not a marker-only line. A Markdown
      // hard break is the one valid non-text continuation of the marker line.
      if (!consumedNewline && first.children[1] && first.children[1].type !== 'break') return;

      const remaining = text.value.slice(match[0].length);
      if (remaining) first.children[0] = { ...text, value: remaining };
      else first.children.shift();
      if (!consumedNewline && first.children[0]?.type === 'break') first.children.shift();
      if (!first.children.length) block.children.shift();

      const kind = match[1].toUpperCase() as BlockKind;
      const spoiler = kind === 'SPOILER';
      block.data = {
        ...block.data,
        hName: spoiler ? 'details' : 'div',
        hProperties: spoiler
          ? { className: ['markdown-spoiler'] }
          : { className: ['markdown-callout', `markdown-callout-${kind.toLowerCase()}`], role: 'note' },
      };
      const title: Paragraph = {
        type: 'paragraph',
        data: { hName: spoiler ? 'summary' : 'p', hProperties: { className: ['markdown-block-title'] } },
        children: [{ type: 'text', value: blockLabels[kind] }],
      };
      block.children.unshift(title);
    });
  };
}
