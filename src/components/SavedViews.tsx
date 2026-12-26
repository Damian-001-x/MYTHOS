import { useRef, useState, type FormEvent } from 'react';
import { BookmarkPlus, Trash2 } from 'lucide-react';
import { createId, type SavedView } from '../lib/archive';

export type ViewSettings = Omit<SavedView, 'id' | 'name'>;

function sameSettings(left: ViewSettings, right: ViewSettings): boolean {
  return (
    left.page === right.page &&
    left.query === right.query &&
    left.filterType === right.filterType &&
    left.status === right.status &&
    left.tag === right.tag &&
    left.favoritesOnly === right.favoritesOnly &&
    left.sort === right.sort &&
    left.layout === right.layout
  );
}

export function SavedViews({
  views,
  current,
  onApply,
  onSave,
  onDelete,
}: {
  views: SavedView[];
  current: ViewSettings;
  onApply: (view: SavedView) => void;
  onSave: (view: SavedView) => string | null;
  onDelete: (id: string) => boolean;
}) {
  const [selectedId, setSelectedId] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const selected = views.find((view) => view.id === selectedId);
  const modified = selected ? !sameSettings(selected, current) : false;

  function closeNaming() {
    setNaming(false);
    setName('');
    setError('');
    saveButton.current?.focus();
  }

  function saveAsNew(event: FormEvent) {
    event.preventDefault();
    const view: SavedView = { ...current, id: createId(), name: name.trim() };
    const result = onSave(view);
    if (result) {
      setError(result);
      return;
    }
    setSelectedId(view.id);
    closeNaming();
  }

  function updateSelected() {
    if (!selected || !window.confirm(`Update the saved view “${selected.name}” with the current filters?`))
      return;
    const result = onSave({ ...current, id: selected.id, name: selected.name });
    setError(result ?? '');
    if (!result) picker.current?.focus();
  }

  return (
    <section className="saved-views" aria-labelledby="saved-views-heading">
      <div className="saved-views-heading">
        <div>
          <h2 id="saved-views-heading">Saved views</h2>
          <p>
            Remember this page’s search, filters, sort and layout. Views are included in backups and cloud
            sync.
          </p>
        </div>
      </div>
      <div className="saved-view-controls">
        <label className="field">
          <span>Saved view for this page</span>
          <select
            ref={picker}
            value={selected?.id ?? ''}
            disabled={!views.length}
            onChange={(event) => {
              const next = views.find((view) => view.id === event.target.value);
              setSelectedId(next?.id ?? '');
              setError('');
              if (next) onApply(next);
            }}
          >
            <option value="">{views.length ? 'Choose a saved view' : 'No saved views yet'}</option>
            {views.map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
          </select>
        </label>
        <button
          ref={saveButton}
          type="button"
          className="button button-subtle"
          onClick={() => {
            setNaming(true);
            setError('');
          }}
        >
          <BookmarkPlus size={15} /> Save current view
        </button>
        {selected && (
          <>
            <button
              type="button"
              className="button button-subtle"
              disabled={!modified}
              onClick={() => {
                onApply(selected);
                picker.current?.focus();
              }}
            >
              Restore view
            </button>
            <button
              type="button"
              className="button button-subtle"
              disabled={!modified}
              onClick={updateSelected}
            >
              Update view
            </button>
            <button
              type="button"
              className="button button-subtle"
              onClick={() => {
                if (onDelete(selected.id)) {
                  setSelectedId('');
                  setError('');
                  saveButton.current?.focus();
                }
              }}
            >
              <Trash2 size={15} /> Delete view
            </button>
          </>
        )}
      </div>
      {selected && (
        <p className="saved-view-status" aria-live="polite">
          {modified
            ? `Filters differ from “${selected.name}”. Restore it, update it or save a new view.`
            : `Using “${selected.name}”.`}
        </p>
      )}
      {naming && (
        <form
          className="saved-view-name"
          onSubmit={saveAsNew}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              closeNaming();
            }
          }}
        >
          <label className="field">
            <span>Name for saved view</span>
            <input
              autoFocus
              maxLength={80}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </label>
          <button type="submit" className="button button-gold">
            Save view
          </button>
          <button type="button" className="button button-ghost" onClick={closeNaming}>
            Cancel
          </button>
        </form>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
