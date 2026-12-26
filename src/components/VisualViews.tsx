import { useId, useRef, useState, type FormEvent } from 'react';
import { BookmarkPlus, Trash2 } from 'lucide-react';
import { createId, type GraphView, type TimelineView, type VisualView } from '../lib/archive';

export type VisualViewSettings = Omit<TimelineView, 'id' | 'name'> | Omit<GraphView, 'id' | 'name'>;

function settingsOf(view: VisualView): VisualViewSettings {
  if (view.kind === 'timeline') {
    return {
      kind: view.kind,
      direction: view.direction,
      era: view.era,
      calendar: view.calendar,
      tag: view.tag,
      relatedId: view.relatedId,
    };
  }
  return {
    kind: view.kind,
    query: view.query,
    relationshipType: view.relationshipType,
    focusId: view.focusId,
    pinnedIds: view.pinnedIds,
    expandedIds: view.expandedIds,
    hiddenIds: view.hiddenIds,
    zoom: view.zoom,
    panX: view.panX,
    panY: view.panY,
  };
}

export function VisualViews({
  views,
  current,
  onApply,
  onSave,
  onDelete,
}: {
  views: VisualView[];
  current: VisualViewSettings;
  onApply: (view: VisualView) => void;
  onSave: (view: VisualView) => string | null;
  onDelete: (id: string) => boolean;
}) {
  const heading = useId();
  const [selectedId, setSelectedId] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const selected = views.find((view) => view.id === selectedId);
  const modified = selected ? JSON.stringify(settingsOf(selected)) !== JSON.stringify(current) : false;
  const label = current.kind === 'timeline' ? 'timeline' : 'diagram';

  function closeNaming() {
    setNaming(false);
    setName('');
    setError('');
    saveButton.current?.focus();
  }
  function saveAsNew(event: FormEvent) {
    event.preventDefault();
    const view: VisualView = { ...current, id: createId(), name: name.trim() };
    const result = onSave(view);
    if (result) {
      setError(result);
      return;
    }
    setSelectedId(view.id);
    closeNaming();
  }
  function update() {
    if (
      !selected ||
      !window.confirm(`Update the saved ${label} view “${selected.name}” with the current settings?`)
    )
      return;
    const result = onSave({ ...current, id: selected.id, name: selected.name });
    setError(result ?? '');
    if (!result) picker.current?.focus();
  }

  return (
    <section className="saved-views visual-views" aria-labelledby={heading}>
      <div className="saved-views-heading">
        <div>
          <h2 id={heading}>Saved {label} views</h2>
          <p>
            {current.kind === 'timeline'
              ? 'Remember the timeline order and filters.'
              : 'Remember the focus, search, relationship filter, diagram nodes, zoom and pan.'}{' '}
            Views are included in JSON backups and private cloud sync.
          </p>
        </div>
      </div>
      <div className="saved-view-controls">
        <label className="field">
          <span>Saved {label} view</span>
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
          onClick={() => setNaming(true)}
        >
          <BookmarkPlus size={15} /> Save current {label} view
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
            <button type="button" className="button button-subtle" disabled={!modified} onClick={update}>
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
            ? `Settings differ from “${selected.name}”. Restore it, update it or save a new view.`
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
            <span>Name for saved {label} view</span>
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
