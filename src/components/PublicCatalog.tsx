import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import { searchPublications, type PublicCatalogPage } from '../lib/publications';
import { MythosMark } from './Visuals';

export default function PublicCatalog({ assistantAction }: { assistantAction?: ReactNode }) {
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<PublicCatalogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Explore public universes · MYTHOS CODEX';
  }, []);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setResult(null);
    void searchPublications(appliedQuery, offset)
      .then((page) => {
        if (!cancelled) setResult(page);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load public universes. Check your connection and try again.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [appliedQuery, offset, refresh]);

  function search(event: FormEvent) {
    event.preventDefault();
    setAppliedQuery(query.trim());
    setOffset(0);
    setRefresh((current) => current + 1);
  }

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
      <main className="shared-main public-catalog">
        <a className="text-link public-back" href="#welcome">
          <ArrowLeft size={15} /> Return to MYTHOS
        </a>
        <p className="eyebrow">✦ &nbsp; WORLDS SHARED BY THEIR CREATORS</p>
        <h1>Explore public universes</h1>
        <p className="shared-intro">
          Discover read-only snapshots published by their creators. Only deliberately selected entries are
          included; a page may not reflect later changes.
        </p>
        <form className="public-search" onSubmit={search}>
          <label className="field">
            <span>Search public titles and descriptions</span>
            <input
              value={query}
              maxLength={120}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Find a world"
            />
          </label>
          <button type="submit" className="button button-gold" disabled={loading}>
            <Search size={15} /> Search
          </button>
        </form>
        {loading ? (
          <p className="shared-count" role="status">
            Loading public universes…
          </p>
        ) : error ? (
          <div role="alert">
            <p className="form-error">{error}</p>
            <button type="button" className="text-button" onClick={() => setRefresh((value) => value + 1)}>
              Try again
            </button>
          </div>
        ) : result?.items.length ? (
          <>
            <p className="shared-count" role="status">
              Showing {offset + 1}–{offset + result.items.length}
              {appliedQuery ? ` for “${appliedQuery}”` : ''}.
            </p>
            <div className="shared-entries">
              {result.items.map((item) => (
                <article className="shared-entry" key={item.id}>
                  <div className="shared-entry-content">
                    <p className="shared-entry-type">
                      PUBLIC SNAPSHOT · {item.entry_count} {item.entry_count === 1 ? 'ENTRY' : 'ENTRIES'}
                    </p>
                    <h2>{item.title}</h2>
                    {item.description && <p className="shared-summary">{item.description}</p>}
                    <p className="shared-detail">Updated {new Date(item.updated_at).toLocaleDateString()}</p>
                    <a className="text-link public-open" href={`#public/${item.id}`}>
                      Explore this universe <ArrowRight size={15} />
                    </a>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : (
          <p className="empty-inline" role="status">
            No public universes match this search.
          </p>
        )}
        {!loading && !error && result && (offset > 0 || result.has_more) && (
          <nav className="public-pagination" aria-label="Public catalog pages">
            <button
              type="button"
              className="button button-subtle"
              disabled={offset === 0}
              onClick={() => setOffset((value) => Math.max(0, value - 20))}
            >
              Previous
            </button>
            <button
              type="button"
              className="button button-subtle"
              disabled={!result.has_more || offset >= 10000}
              onClick={() => setOffset((value) => value + 20)}
            >
              Next
            </button>
          </nav>
        )}
      </main>
      <footer className="shared-footer">✧ &nbsp; MYTHOS CODEX · PUBLIC SNAPSHOTS</footer>
    </div>
  );
}
