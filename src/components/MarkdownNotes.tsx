import { lazy, Suspense } from 'react';
import type { Entry } from '../lib/archive';

const ReactMarkdown = lazy(() => import('react-markdown'));

// Preview and saved-entry rendering share the same Markdown and mention rules.
// Without onOpenEntry, every link is inert so previewing a draft cannot navigate
// away or fetch a remote resource. Embedded images are omitted in both modes.
export function MarkdownNotes({
  body,
  entries,
  onOpenEntry,
}: {
  body: string;
  entries: Entry[];
  onOpenEntry?: (id: string) => void;
}) {
  return (
    <Suspense fallback={<span>Loading notes…</span>}>
      <ReactMarkdown
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith('#entry:')) {
              const target = entries.find((item) => `#entry:${encodeURIComponent(item.id)}` === href);
              if (!target) return <span className="broken-link">{children} (missing entry)</span>;
              const label = `${target.title}${target.archivedAt ? ' (archived)' : ''}`;
              return onOpenEntry ? (
                <button type="button" className="inline-entry-link" onClick={() => onOpenEntry(target.id)}>
                  {label}
                </button>
              ) : (
                <span className="preview-entry-mention">{label}</span>
              );
            }
            return onOpenEntry ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            );
          },
          img: ({ alt }) => (
            <span className="markdown-image-note">[Image omitted{alt ? `: ${alt}` : ''}]</span>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </Suspense>
  );
}
