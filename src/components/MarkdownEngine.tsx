import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkMythosBlocks } from '../lib/markdown-blocks';

// Loaded only when notes are rendered. The wrapper keeps wide tables usable
// with a keyboard on small screens without altering the stored Markdown.
export default function MarkdownEngine({ body, components }: { body: string; components?: Components }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMythosBlocks]}
      components={{
        table: ({ node: _node, ...props }) => (
          <div className="markdown-table-scroll" role="region" aria-label="Markdown table" tabIndex={0}>
            <table {...props} />
          </div>
        ),
        input: ({ type, checked }) =>
          type === 'checkbox' ? (
            <input
              type="checkbox"
              checked={checked}
              disabled
              aria-label={checked ? 'Completed task' : 'Incomplete task'}
            />
          ) : null,
        ...components,
      }}
    >
      {body}
    </ReactMarkdown>
  );
}
