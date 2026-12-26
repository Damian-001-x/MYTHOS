import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BookOpen } from 'lucide-react';
import { displayType } from '../lib/archive';
import { readShare, type SharedArchive as SharedArchiveData } from '../lib/sharing';
import { readPublication } from '../lib/publications';
import { MythosMark, Status, TypeIcon } from './Visuals';

const MarkdownEngine = lazy(() => import('./MarkdownEngine'));

export default function SharedArchive({
  token,
  assistantAction,
  kind = 'share',
}: {
  token: string;
  assistantAction?: ReactNode;
  kind?: 'share' | 'public';
}) {
  const [archive, setArchive] = useState<(SharedArchiveData & { description?: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    setArchive(null);
    setLoading(true);
    setError('');
    void (kind === 'public' ? readPublication(token) : readShare(token))
      .then((result) => {
        if (!cancelled) setArchive(result);
      })
      .catch(() => {
        if (!cancelled)
          setError(
            kind === 'public'
              ? 'Could not load this public universe. Check your connection and try again.'
              : 'Could not load this shared archive. Check your connection and try again.',
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, kind]);

  const matching =
    archive?.entries.filter((entry) =>
      `${entry.title} ${entry.summary} ${entry.tags.join(' ')}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
    ) || [];

  return (
    <div className="shared-page">
      <header className="shared-header">
        <MythosMark size={38} />
        <div>
          <strong>MYTHOS CODEX</strong>
          <span>THE GRAND ARCHIVE OF WORLDS</span>
        </div>
        {assistantAction}
      </header>
      <main className="shared-main">
        {loading ? (
          <p role="status">Opening the shared archive…</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : !archive ? (
          <div className="shared-empty">
            <BookOpen size={30} />
            <h1>{kind === 'public' ? 'Public page unavailable' : 'Link unavailable'}</h1>
            <p>
              {kind === 'public'
                ? 'This page may have been unpublished.'
                : 'This link may have expired or been revoked. Ask the creator for a new one.'}
            </p>
            {kind === 'public' && (
              <a href="#discover" className="text-link">
                Browse public universes
              </a>
            )}
          </div>
        ) : (
          <>
            {kind === 'public' && (
              <a href="#discover" className="text-link public-back">
                ← Browse public universes
              </a>
            )}
            <p className="eyebrow">
              ✦ &nbsp; {kind === 'public' ? 'A PUBLIC READ-ONLY SNAPSHOT' : 'A READ-ONLY SNAPSHOT'}
            </p>
            <h1>{archive.name}</h1>
            {kind === 'public' && archive.description && (
              <p className="shared-intro">{archive.description}</p>
            )}
            <p className="shared-intro">
              A selection from this universe, shared by its creator. This is a snapshot and may not reflect
              later changes.
            </p>
            <label className="field shared-search">
              <span>{kind === 'public' ? 'Search published entries' : 'Search shared entries'}</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search names, summaries, or tags"
              />
            </label>
            <p className="shared-count" role="status">
              {matching.length} {matching.length === 1 ? 'entry' : 'entries'}
            </p>
            <div className="shared-entries">
              {matching.map((entry) => (
                <article className="shared-entry" key={entry.id}>
                  {entry.image && <img className="shared-cover" src={entry.image} alt="" loading="lazy" />}
                  <div className="shared-entry-content">
                    <div className="shared-entry-type">
                      <TypeIcon type={entry.type} size={15} /> {displayType(entry)}
                    </div>
                    <h2>{entry.title}</h2>
                    <Status status={entry.status} />
                    {entry.summary && <p className="shared-summary">{entry.summary}</p>}
                    {entry.aliases.length > 0 && (
                      <p className="shared-detail">
                        <strong>Also known as:</strong> {entry.aliases.join(', ')}
                      </p>
                    )}
                    {(entry.eventDate || entry.eventEndDate) && (
                      <p className="shared-detail">
                        <strong>Date:</strong>{' '}
                        {[entry.eventDate, entry.eventEndDate].filter(Boolean).join(' — ')}
                        {entry.eventEra ? ` · ${entry.eventEra}` : ''}
                        {entry.eventCalendar ? ` · ${entry.eventCalendar}` : ''}
                      </p>
                    )}
                    {entry.fields.length > 0 && (
                      <dl className="shared-fields">
                        {entry.fields
                          .filter((field) => field.value)
                          .map((field, index) => (
                            <div key={`${field.label}-${index}`}>
                              <dt>{field.label}</dt>
                              <dd>{field.value}</dd>
                            </div>
                          ))}
                      </dl>
                    )}
                    {entry.body && (
                      <div className="shared-markdown">
                        <Suspense fallback={<p>Loading notes…</p>}>
                          <MarkdownEngine
                            body={entry.body}
                            components={{
                              img: () => null,
                              a: ({ href, children }) =>
                                href && /^https?:\/\//i.test(href) ? (
                                  <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                                    {children}
                                  </a>
                                ) : (
                                  <span>{children}</span>
                                ),
                            }}
                          />
                        </Suspense>
                      </div>
                    )}
                    {entry.tags.length > 0 && (
                      <p className="shared-tags">
                        {entry.tags.map((tag) => (
                          <span key={tag}>{tag}</span>
                        ))}
                      </p>
                    )}
                  </div>
                </article>
              ))}
              {!matching.length && (
                <p className="empty-inline">
                  No {kind === 'public' ? 'published' : 'shared'} entries match your search.
                </p>
              )}
            </div>
          </>
        )}
      </main>
      <footer className="shared-footer">✧ &nbsp; MYTHOS CODEX · SHARED BY ITS CREATOR</footer>
    </div>
  );
}
