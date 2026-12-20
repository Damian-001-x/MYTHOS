import { useMemo, useState, type FormEvent } from 'react';
import { ChevronDown, MapPin, Plus } from 'lucide-react';
import type { Workspace } from '../lib/archive';
import { buildLocationHierarchy, locationParentLinks } from '../lib/locations';

const PAGE_SIZE = 100;

export function LocationHierarchy({
  workspace,
  onOpen,
  onAddParent,
  onRemoveParent,
}: {
  workspace: Workspace;
  onOpen: (id: string) => void;
  onAddParent: (childId: string, parentId: string) => string | null;
  onRemoveParent: (id: string) => void;
}) {
  const [childId, setChildId] = useState('');
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const active = useMemo(
    () =>
      workspace.entries
        .filter((entry) => entry.type === 'World' && !entry.archivedAt)
        .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)),
    [workspace.entries],
  );
  const hierarchy = useMemo(() => buildLocationHierarchy(workspace), [workspace]);
  const links = useMemo(() => locationParentLinks(workspace), [workspace]);
  const child = active.find((entry) => entry.id === childId);
  const parent = active.find((entry) => entry.id === parentId && entry.id !== childId);
  const selectedLinks = links.filter((link) => link.sourceId === child?.id);
  const byId = new Map(workspace.entries.map((entry) => [entry.id, entry]));

  function addParent(event: FormEvent) {
    event.preventDefault();
    if (!child || !parent) return;
    const result = onAddParent(child.id, parent.id);
    setError(result ?? '');
    if (!result) setParentId('');
  }

  return (
    <details className="location-panel">
      <summary>
        <span className="location-summary-label">
          <MapPin size={17} /> Location hierarchy
        </span>
        <span className="location-summary-meta">
          <small>
            {active.length} {active.length === 1 ? 'location' : 'locations'} · optional
          </small>
          <ChevronDown size={16} className="location-chevron" />
        </span>
      </summary>
      <div className="location-panel-body">
        <p>
          Place one world or realm inside another, without requiring fixed levels. Parent links are ordinary
          “part of” connections, included in JSON backups and in cloud sync when connected. Archived links are
          kept. A free-text “Parent location” detail is not linked automatically.
        </p>
        {active.length ? (
          <>
            <form className="location-form" onSubmit={addParent}>
              <label className="field">
                <span>Location</span>
                <select
                  value={child?.id ?? ''}
                  onChange={(event) => {
                    setChildId(event.target.value);
                    setParentId('');
                    setError('');
                  }}
                >
                  <option value="">Choose a location</option>
                  {active.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Parent location</span>
                <select
                  value={parent?.id ?? ''}
                  onChange={(event) => {
                    setParentId(event.target.value);
                    setError('');
                  }}
                  disabled={!child || active.length < 2}
                >
                  <option value="">Choose a parent</option>
                  {active
                    .filter((entry) => entry.id !== child?.id)
                    .map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title}
                      </option>
                    ))}
                </select>
              </label>
              <button type="submit" className="button button-subtle" disabled={!child || !parent}>
                <Plus size={15} /> Add parent
              </button>
            </form>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {child && selectedLinks.length > 0 && (
              <div className="location-current">
                <p>
                  Existing parent {selectedLinks.length === 1 ? 'connection' : 'connections'} for{' '}
                  <strong>{child.title}</strong>:
                </p>
                <ul>
                  {selectedLinks.map((link) => {
                    const target = byId.get(link.targetId)!;
                    return (
                      <li key={link.id}>
                        <span>
                          {target.title}
                          {target.archivedAt ? ' (archived)' : ''}
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => onRemoveParent(link.id)}
                          aria-label={`Remove ${target.title} as parent of ${child.title}`}
                        >
                          Remove parent
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p>Remove an existing parent before adding a different one.</p>
              </div>
            )}
            {(hierarchy.cycle || hierarchy.multipleParents) && (
              <p className="location-warning" role="status">
                Some existing “part of” connections{' '}
                {hierarchy.cycle && hierarchy.multipleParents
                  ? 'form a cycle or have multiple parents'
                  : hierarchy.cycle
                    ? 'form a cycle'
                    : 'have multiple parents'}
                . Review the parent connections below; nothing has been changed automatically.
              </p>
            )}
            <div className="location-list-heading">
              <h2>Locations</h2>
              <span>
                Showing {Math.min(limit, hierarchy.rows.length)} of {hierarchy.rows.length}
              </span>
            </div>
            <ol className="location-tree" aria-label="Location hierarchy">
              {hierarchy.rows.slice(0, limit).map(({ entry, depth, parents }) => (
                <li key={entry.id} style={{ paddingInlineStart: `${Math.min(depth, 6) * 1.1}rem` }}>
                  <span aria-hidden="true" className="location-branch">
                    {depth ? '↳' : '✦'}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="text-button location-open"
                      onClick={() => onOpen(entry.id)}
                    >
                      {entry.title}
                    </button>
                    <small>
                      Level {depth + 1}
                      {parents.length > 0
                        ? ` · ${parents.length === 1 ? 'Parent' : 'Parents'}: ${parents.map((item) => `${item.title}${item.archivedAt ? ' (archived)' : ''}`).join(', ')}`
                        : ''}
                    </small>
                  </div>
                </li>
              ))}
            </ol>
            {limit < hierarchy.rows.length && (
              <button
                type="button"
                className="button button-subtle"
                onClick={() => setLimit((value) => value + PAGE_SIZE)}
              >
                Show more locations
              </button>
            )}
          </>
        ) : (
          <p className="empty-inline">Create a world or realm to begin a location hierarchy.</p>
        )}
      </div>
    </details>
  );
}
