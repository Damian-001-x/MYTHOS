import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MarkdownEngine from '../components/MarkdownEngine';

const render = (body: string) => renderToStaticMarkup(<MarkdownEngine body={body} />);

describe('Markdown callouts and spoiler blocks', () => {
  it('renders supported callouts while keeping formatted Markdown content', () => {
    for (const [kind, label] of [
      ['NOTE', 'Note'],
      ['TIP', 'Tip'],
      ['IMPORTANT', 'Important'],
      ['WARNING', 'Warning'],
      ['CAUTION', 'Caution'],
    ]) {
      const html = render(`> [!${kind.toLowerCase()}]\n> A **bright** detail`);
      expect(html).toContain(`class="markdown-callout markdown-callout-${kind.toLowerCase()}"`);
      expect(html).toContain('role="note"');
      expect(html).toContain(`<p class="markdown-block-title">${label}</p>`);
      expect(html).toContain('<strong>bright</strong>');
      expect(html).not.toContain(`[!${kind}`);
    }
  });

  it('renders closed semantic spoilers with nested lists and tables', () => {
    const html = render(
      '> [!SPOILER]\n>\n> - First\n> - Second\n>\n> | Name | Value |\n> | --- | --- |\n> | A | B |',
    );
    expect(html).toContain('<details class="markdown-spoiler">');
    expect(html).toContain('<summary class="markdown-block-title">Spoiler</summary>');
    expect(html).not.toContain('<details class="markdown-spoiler" open');
    expect(html).toContain('<li>First</li>');
    expect(html).toContain('<table>');
    expect(html).toContain('role="region" aria-label="Markdown table"');
  });

  it('does not reinterpret ordinary, escaped, unknown, inline or fenced markers', () => {
    const html = render(
      [
        '> [!NOTE] **same line**',
        '',
        '> \\[!NOTE]',
        '',
        '> &#91;!NOTE]',
        '',
        '> [!UNKNOWN]',
        '',
        '```text',
        '> [!SPOILER]',
        '> Not a spoiler',
        '```',
      ].join('\n'),
    );
    expect(html).not.toContain('markdown-callout');
    expect(html).not.toContain('markdown-spoiler');
    expect(html.match(/<blockquote>/g)).toHaveLength(4);
    expect(html).toContain('[!UNKNOWN]');
    expect(html).toContain('&gt; [!SPOILER]');
  });

  it('handles hard line breaks, empty markers, following blocks and nested notes', () => {
    const html = render(
      [
        '> [!NOTE]  ',
        '> **Formatted** on the next line',
        '',
        '> [!TIP]',
        '> ',
        '> Tip paragraph.',
        '> ',
        '> > [!WARNING]',
        '> > Nested warning.',
        '',
        '> [!CAUTION]',
      ].join('\n'),
    );
    expect(html).toContain('<p><strong>Formatted</strong> on the next line</p>');
    expect(html).toContain('Tip paragraph.');
    expect(html).toContain('Nested warning.');
    expect(html).toContain('markdown-callout-caution');
    expect(html).not.toContain('[!NOTE]');
    expect(html).not.toContain('<br/>');
  });

  it('does not activate raw HTML or unsafe links within a block', () => {
    const html = render('> [!NOTE]\n> <img src=x onerror=alert(1)> [unsafe](javascript:alert(1))');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
