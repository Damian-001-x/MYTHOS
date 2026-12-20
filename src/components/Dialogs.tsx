import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowRight,
  Bold,
  BookOpen,
  Check,
  Clock3,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from './Modal';
import { EntryImage, Status, TypeIcon } from './Visuals';
import {
  canonStatuses,
  entryTypes,
  formatRelative,
  searchEntries,
  snapshotEntry,
  snapshotSchema,
  type Collection,
  type Entry,
  type EntrySnapshot,
  type EntryType,
  type Relationship,
  type Workspace,
} from '../lib/archive';

const ReactMarkdown = lazy(() => import('react-markdown'));

function useGuardedClose(dirty: boolean, onClose: () => void) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return () => {
    if (!dirty || window.confirm('Discard your unsaved changes?')) onClose();
  };
}

const emptySnapshot = (type: EntryType): EntrySnapshot => ({
  title: '',
  type,
  summary: '',
  body: '',
  status: 'Draft',
  tags: [],
  image: '',
  eventDate: '',
  eventOrder: null,
});

export function EntryEditor({
  entry,
  defaultType,
  onClose,
  onSave,
}: {
  entry?: Entry;
  defaultType: EntryType;
  onClose: () => void;
  onSave: (entry: EntrySnapshot) => string | null;
}) {
  const [form, setForm] = useState<EntrySnapshot>(entry ? snapshotEntry(entry) : emptySnapshot(defaultType));
  const [tags, setTags] = useState(form.tags.join(', '));
  const [error, setError] = useState('');
  const [imageLoading, setImageLoading] = useState(false);
  const original = useRef(JSON.stringify({ form, tags }));
  const guardedClose = useGuardedClose(
    imageLoading || JSON.stringify({ form, tags }) !== original.current,
    onClose,
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const update = <K extends keyof EntrySnapshot>(key: K, value: EntrySnapshot[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('Give this entry a name before saving.');
      return;
    }
    const cleanedTags = [
      ...new Set(
        tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ];
    if (cleanedTags.length > 20 || cleanedTags.some((tag) => tag.length > 40)) {
      setError('Use up to 20 tags, each 40 characters or fewer.');
      return;
    }
    const parsed = snapshotSchema.safeParse({ ...form, title: form.title.trim(), tags: cleanedTags });
    if (!parsed.success) {
      setError('Check the entry fields and enter a finite timeline number.');
      return;
    }
    if (imageLoading) {
      setError('Please wait for the image to finish loading.');
      return;
    }
    const saveError = onSave(parsed.data);
    if (saveError) setError(saveError);
  }
  function formatBody(prefix: string, suffix = '', placeholder = 'text') {
    const area = bodyRef.current;
    if (!area) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const selection = form.body.slice(start, end) || placeholder;
    update('body', `${form.body.slice(0, start)}${prefix}${selection}${suffix}${form.body.slice(end)}`);
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(start + prefix.length, start + prefix.length + selection.length);
    });
  }
  function upload(file?: File) {
    if (!file) return;
    if (
      !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) ||
      file.size > 1_000_000
    ) {
      setError('Choose a PNG, JPEG, WebP, or GIF of 1 MB or less. Larger files can exceed browser storage.');
      return;
    }
    const reader = new FileReader();
    setImageLoading(true);
    reader.onload = () => {
      update('image', String(reader.result));
      setImageLoading(false);
      setError('');
    };
    reader.onerror = () => {
      setImageLoading(false);
      setError('Could not read that image. Please try again.');
    };
    reader.readAsDataURL(file);
  }
  return (
    <Modal title={entry ? 'Edit entry' : 'Create an entry'} eyebrow="THE CODEX" onClose={guardedClose} wide>
      <form onSubmit={submit} className="editor-form">
        <p className="modal-intro">
          {entry
            ? 'Every detail has a place in your story.'
            : 'Give an idea a home in your universe. You can always add more later.'}
        </p>
        <div className="form-grid">
          <label className="field field-wide">
            <span>
              Entry name <b>*</b>
            </span>
            <input
              autoFocus
              maxLength={120}
              value={form.title}
              onChange={(e) => update('title', e.target.value)}
              placeholder="e.g. The city beneath the stars"
            />
          </label>
          <label className="field">
            <span>Entry type</span>
            <select value={form.type} onChange={(e) => update('type', e.target.value as EntryType)}>
              {entryTypes.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Canon status</span>
            <select
              value={form.status}
              onChange={(e) => update('status', e.target.value as EntrySnapshot['status'])}
            >
              {canonStatuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          <label className="field field-wide">
            <span>Short description</span>
            <input
              maxLength={500}
              value={form.summary}
              onChange={(e) => update('summary', e.target.value)}
              placeholder="A sentence to remember it by"
            />
          </label>
          {form.type === 'Event' && (
            <>
              <label className="field">
                <span>Fictional date</span>
                <input
                  maxLength={120}
                  value={form.eventDate}
                  onChange={(e) => update('eventDate', e.target.value)}
                  placeholder="e.g. 842 of the Third Age"
                />
              </label>
              <label className="field">
                <span>
                  Timeline order <small>(optional number)</small>
                </span>
                <input
                  type="number"
                  value={form.eventOrder ?? ''}
                  onChange={(e) =>
                    update('eventOrder', e.target.value === '' ? null : Number(e.target.value))
                  }
                  placeholder="e.g. 842"
                />
              </label>
            </>
          )}
          <div className="field field-wide">
            <label htmlFor="entry-body">
              Story & notes <small>Markdown supported</small>
            </label>
            <div className="editor-toolbar" role="toolbar" aria-label="Text formatting">
              <button type="button" onClick={() => formatBody('**', '**')} aria-label="Bold">
                <Bold size={15} />
              </button>
              <button type="button" onClick={() => formatBody('*', '*')} aria-label="Italic">
                <Italic size={15} />
              </button>
              <button type="button" onClick={() => formatBody('## ', '', 'Heading')} aria-label="Heading">
                <Heading2 size={16} />
              </button>
              <button type="button" onClick={() => formatBody('- ', '', 'List item')} aria-label="List item">
                <List size={16} />
              </button>
              <span>MARKDOWN</span>
            </div>
            <textarea
              id="entry-body"
              ref={bodyRef}
              rows={6}
              maxLength={50000}
              value={form.body}
              onChange={(e) => update('body', e.target.value)}
              placeholder="What should your future self know about this?"
            />
          </div>
          <label className="field field-wide">
            <span>
              Tags <small>separated by commas</small>
            </span>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="e.g. ancient magic, main cast"
            />
          </label>
          <div className="field field-wide">
            <span>
              Cover image <small>optional · 1 MB or less</small>
            </span>
            <div className="upload-row">
              <button
                type="button"
                className="button button-subtle"
                disabled={imageLoading}
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus size={16} />{' '}
                {imageLoading ? 'Loading image…' : form.image ? 'Change image' : 'Choose an image'}
              </button>
              {form.image && (
                <button
                  type="button"
                  className="text-button"
                  disabled={imageLoading}
                  onClick={() => update('image', '')}
                >
                  Remove image
                </button>
              )}
              <input
                ref={fileRef}
                className="sr-only"
                type="file"
                tabIndex={-1}
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload cover image"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  upload(file);
                }}
              />
            </div>
          </div>
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button className="button button-gold" type="submit" disabled={imageLoading}>
            <Check size={16} /> {imageLoading ? 'Loading image…' : entry ? 'Save changes' : 'Create entry'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function SearchDialog({
  workspace,
  onClose,
  onOpenEntry,
}: {
  workspace: Workspace;
  onClose: () => void;
  onOpenEntry: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const matches = searchEntries(workspace.entries, workspace.relationships, query).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
  const results = matches.slice(0, 12);
  return (
    <Modal title="Search your archive" eyebrow="FIND A THREAD" onClose={onClose}>
      <div className="search-dialog-body">
        <div className="search-field-large">
          <Search size={19} />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search names, notes, tags, or connections…"
            aria-label="Search archive"
          />
          <kbd>ESC</kbd>
        </div>
        <p className="result-label" role="status">
          {query
            ? `${matches.length} ${matches.length === 1 ? 'RESULT' : 'RESULTS'}${matches.length > 12 ? ' · SHOWING FIRST 12' : ''}`
            : 'RECENTLY UPDATED'}
        </p>
        <div className="search-results">
          {results.map((entry) => (
            <button key={entry.id} onClick={() => onOpenEntry(entry.id)} className="search-result">
              <div className="search-result-thumb">
                <EntryImage entry={entry} />
              </div>
              <span>
                <strong>{entry.title}</strong>
                <small>
                  {entry.type} · {entry.status}
                </small>
              </span>
              <ArrowRight size={16} />
            </button>
          ))}
          {!results.length && <p className="empty-inline">No entries found. Try a different name or tag.</p>}
        </div>
      </div>
    </Modal>
  );
}

export function EntryDetail({
  entry,
  entries,
  relationships,
  onClose,
  onEdit,
  onFavorite,
  onArchive,
  onOpenEntry,
  onConnect,
  onRemoveRelationship,
  onRestoreRevision,
}: {
  entry: Entry;
  entries: Entry[];
  relationships: Relationship[];
  onClose: () => void;
  onEdit: () => void;
  onFavorite: () => void;
  onArchive: () => void;
  onOpenEntry: (id: string) => void;
  onConnect: () => void;
  onRemoveRelationship: (id: string) => void;
  onRestoreRevision: (revisionId: string) => void;
}) {
  const [tab, setTab] = useState<'overview' | 'history'>('overview');
  const tabId = useId();
  const overviewTab = useRef<HTMLButtonElement>(null);
  const historyTab = useRef<HTMLButtonElement>(null);
  const links = relationships.filter((link) => link.sourceId === entry.id || link.targetId === entry.id);
  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 'overview'
        : event.key === 'End'
          ? 'history'
          : tab === 'overview'
            ? 'history'
            : 'overview';
    setTab(next);
    (next === 'overview' ? overviewTab : historyTab).current?.focus();
  }
  return (
    <Modal
      title={entry.title}
      eyebrow={`${entry.type.toUpperCase()} · ${entry.archivedAt ? 'ARCHIVED' : 'CODEX ENTRY'}`}
      onClose={onClose}
      drawer
    >
      <div className="detail-scroll">
        {entry.image && (
          <div className="detail-cover">
            <EntryImage entry={entry} />
          </div>
        )}
        <div className="detail-content">
          <div className="detail-meta">
            <Status status={entry.status} />
            <span>Edited {formatRelative(entry.updatedAt)}</span>
            <button
              className={`icon-button detail-favorite ${entry.favorite ? 'is-favorite' : ''}`}
              onClick={onFavorite}
              aria-label={entry.favorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-pressed={entry.favorite}
            >
              <Star size={17} fill={entry.favorite ? 'currentColor' : 'none'} />
            </button>
          </div>
          <p className="detail-summary">{entry.summary || 'A story waiting to be written.'}</p>
          <div className="detail-actions">
            <button className="button button-gold" onClick={onEdit}>
              Edit entry
            </button>
            <button className="button button-subtle" onClick={onConnect} disabled={!!entry.archivedAt}>
              <Link2 size={15} /> Connect
            </button>
            <button
              className="icon-button danger-button"
              onClick={onArchive}
              title={entry.archivedAt ? 'Restore entry' : 'Archive entry'}
              aria-label={entry.archivedAt ? 'Restore entry' : 'Archive entry'}
            >
              {entry.archivedAt ? <RotateCcw size={17} /> : <Trash2 size={17} />}
            </button>
          </div>
          <div className="tabs" role="tablist" aria-label="Entry details" onKeyDown={navigateTabs}>
            <button
              ref={overviewTab}
              id={`${tabId}-overview-tab`}
              role="tab"
              aria-selected={tab === 'overview'}
              aria-controls={`${tabId}-overview-panel`}
              tabIndex={tab === 'overview' ? 0 : -1}
              onClick={() => setTab('overview')}
            >
              Overview
            </button>
            <button
              ref={historyTab}
              id={`${tabId}-history-tab`}
              role="tab"
              aria-selected={tab === 'history'}
              aria-controls={`${tabId}-history-panel`}
              tabIndex={tab === 'history' ? 0 : -1}
              onClick={() => setTab('history')}
            >
              Revision history <span>{entry.revisions.length}</span>
            </button>
          </div>
          <div
            className="detail-section"
            role="tabpanel"
            id={`${tabId}-overview-panel`}
            aria-labelledby={`${tabId}-overview-tab`}
            tabIndex={0}
            hidden={tab !== 'overview'}
          >
            {entry.eventDate && (
              <div className="detail-date">
                <Clock3 size={15} /> {entry.eventDate}
              </div>
            )}
            <h3>THE STORY SO FAR</h3>
            <div className="detail-body">
              {entry.body ? (
                <Suspense fallback={<span>Loading notes…</span>}>
                  <ReactMarkdown
                    components={{
                      a: ({ href, children }) => (
                        <a href={href} target="_blank" rel="noopener noreferrer">
                          {children}
                        </a>
                      ),
                      img: ({ alt }) => (
                        <span className="markdown-image-note">[Image omitted{alt ? `: ${alt}` : ''}]</span>
                      ),
                    }}
                  >
                    {entry.body}
                  </ReactMarkdown>
                </Suspense>
              ) : (
                'No notes yet. Add the details that make this entry yours.'
              )}
            </div>
            {entry.tags.length > 0 && (
              <>
                <h3>TAGS</h3>
                <div className="tag-list">
                  {entry.tags.map((tag) => (
                    <span className="tag" key={tag}>
                      {tag}
                    </span>
                  ))}
                </div>
              </>
            )}
            <div className="detail-section-heading">
              <h3>
                CONNECTIONS <span>{links.length}</span>
              </h3>
              <button className="text-button" onClick={onConnect} disabled={!!entry.archivedAt}>
                <Plus size={14} /> Add
              </button>
            </div>
            {links.length ? (
              <div className="connection-list">
                {links.map((link) => {
                  const other = entries.find(
                    (item) => item.id === (link.sourceId === entry.id ? link.targetId : link.sourceId),
                  );
                  if (!other)
                    return (
                      <div className="broken-link" key={link.id}>
                        Missing entry · {link.type}
                      </div>
                    );
                  return (
                    <div className="connection-row" key={link.id}>
                      <button className="connection-main" onClick={() => onOpenEntry(other.id)}>
                        <span className="connection-icon">
                          <TypeIcon type={other.type} />
                        </span>
                        <span>
                          <strong>
                            {other.title}
                            {other.archivedAt ? ' (archived)' : ''}
                          </strong>
                          <small>{link.sourceId === entry.id ? link.type : `${link.type} · incoming`}</small>
                        </span>
                      </button>
                      <button
                        className="icon-button remove-link"
                        onClick={() => onRemoveRelationship(link.id)}
                        title="Remove connection"
                        aria-label={`Remove connection to ${other.title}`}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="empty-inline">Nothing connected yet. Every story starts somewhere.</p>
            )}
          </div>
          <div
            className="detail-section"
            role="tabpanel"
            id={`${tabId}-history-panel`}
            aria-labelledby={`${tabId}-history-tab`}
            tabIndex={0}
            hidden={tab !== 'history'}
          >
            <h3>PREVIOUS VERSIONS</h3>
            <p className="muted-copy">
              Every edit keeps the previous version on this device. Restoring creates another revision.
            </p>
            {entry.revisions.length ? (
              <div className="revision-list">
                {entry.revisions.map((revision) => (
                  <div key={revision.id} className="revision-row">
                    <span>
                      <strong>{revision.snapshot.title}</strong>
                      <small>
                        {new Date(revision.savedAt).toLocaleString()} · {revision.snapshot.status}
                      </small>
                    </span>
                    <button className="text-button" onClick={() => onRestoreRevision(revision.id)}>
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-inline">No earlier versions yet. Edit this entry to create one.</p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function ConnectDialog({
  source,
  entries,
  onClose,
  onSave,
}: {
  source: Entry;
  entries: Entry[];
  onClose: () => void;
  onSave: (targetId: string, type: string) => string | null;
}) {
  const available = entries.filter((entry) => !entry.archivedAt && entry.id !== source.id);
  const [target, setTarget] = useState(available[0]?.id ?? '');
  const [type, setType] = useState('connected to');
  const [error, setError] = useState('');
  return (
    <Modal title="Connect an entry" eyebrow="EVERY STORY IS CONNECTED" onClose={onClose}>
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          const saveError = onSave(target, type);
          if (saveError) setError(saveError);
        }}
      >
        <p className="modal-intro">
          Create a meaningful link from <strong>{source.title}</strong> to another entry.
        </p>
        {available.length ? (
          <>
            <label className="field">
              <span>Relationship</span>
              <input
                autoFocus
                maxLength={60}
                value={type}
                onChange={(event) => setType(event.target.value)}
                placeholder="e.g. member of, guardian of"
              />
            </label>
            <label className="field">
              <span>Connected entry</span>
              <select value={target} onChange={(event) => setTarget(event.target.value)}>
                {available.map((entry) => (
                  <option value={entry.id} key={entry.id}>
                    {entry.title} · {entry.type}
                  </option>
                ))}
              </select>
            </label>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="button button-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="button button-gold">
                <Link2 size={16} /> Add connection
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="empty-inline">Create another entry before making a connection.</p>
            <div className="modal-actions">
              <button type="button" className="button button-ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

export function CollectionEditor({
  entries,
  collection,
  onClose,
  onSave,
  onDelete,
}: {
  entries: Entry[];
  collection?: Collection;
  onClose: () => void;
  onSave: (name: string, description: string, ids: string[]) => string | null;
  onDelete: () => void;
}) {
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [selected, setSelected] = useState<string[]>(collection?.entryIds ?? []);
  const [error, setError] = useState('');
  const original = useRef(JSON.stringify({ name, description, selected }));
  const guardedClose = useGuardedClose(
    JSON.stringify({ name, description, selected }) !== original.current,
    onClose,
  );
  return (
    <Modal
      title={collection ? 'Edit collection' : 'Create a collection'}
      eyebrow="CURATE YOUR WORLD"
      onClose={guardedClose}
    >
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('Give your collection a name.');
            return;
          }
          const saveError = onSave(name.trim(), description, selected);
          if (saveError) setError(saveError);
        }}
      >
        <p className="modal-intro">Gather the entries that belong together.</p>
        <label className="field">
          <span>Collection name</span>
          <input
            autoFocus
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. The founding legends"
          />
        </label>
        <label className="field">
          <span>Description</span>
          <input
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What brings these stories together?"
          />
        </label>
        <div className="field">
          <span>
            Choose entries <small>{selected.length} selected</small>
          </span>
          <div className="check-list">
            {entries
              .filter((entry) => !entry.archivedAt)
              .map((entry) => (
                <label key={entry.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(entry.id)}
                    onChange={() =>
                      setSelected((current) =>
                        current.includes(entry.id)
                          ? current.filter((id) => id !== entry.id)
                          : [...current, entry.id],
                      )
                    }
                  />
                  <TypeIcon type={entry.type} size={15} />
                  <span>{entry.title}</span>
                  <small>{entry.type}</small>
                </label>
              ))}
            {!entries.some((entry) => !entry.archivedAt) && (
              <p className="empty-inline">Create an entry first, or add entries later.</p>
            )}
          </div>
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          {collection && (
            <button type="button" className="text-button delete-collection" onClick={onDelete}>
              Delete collection
            </button>
          )}
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button type="submit" className="button button-gold">
            <Check size={16} /> Save collection
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function UniverseEditor({
  workspace,
  onClose,
  onSave,
}: {
  workspace: Workspace;
  onClose: () => void;
  onSave: (name: string, description: string) => void;
}) {
  const [name, setName] = useState(workspace.universe.name);
  const [description, setDescription] = useState(workspace.universe.description);
  const [error, setError] = useState('');
  const original = useRef(JSON.stringify({ name, description }));
  const guardedClose = useGuardedClose(JSON.stringify({ name, description }) !== original.current, onClose);
  return (
    <Modal title="Your universe" eyebrow="THE WORLD YOU'RE BUILDING" onClose={guardedClose}>
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('Your universe needs a name.');
            return;
          }
          onSave(name.trim(), description);
        }}
      >
        <p className="modal-intro">Make this world your own.</p>
        <label className="field">
          <span>Universe name</span>
          <input autoFocus maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea
            maxLength={500}
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button type="submit" className="button button-gold">
            Save universe
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ImportDialog({
  workspace,
  onClose,
  onConfirm,
}: {
  workspace: Workspace;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title="Restore this backup?" eyebrow="IMPORT ARCHIVE" onClose={onClose}>
      <div className="simple-form">
        <p className="modal-intro">
          This will replace the archive currently saved in this browser. Export your current archive first if
          you want to keep it.
        </p>
        <div className="import-summary">
          <Upload size={20} />
          <div>
            <strong>{workspace.universe.name}</strong>
            <span>
              {workspace.entries.length} entries · {workspace.relationships.length} connections ·{' '}
              {workspace.collections.length} collections
            </span>
          </div>
        </div>
        <div className="modal-actions">
          <button className="button button-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-gold" onClick={onConfirm}>
            Replace and restore
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function EmptyState({
  title,
  description,
  action,
  onAction,
}: {
  title: string;
  description: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <BookOpen size={22} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && onAction && (
        <button className="button button-subtle" onClick={onAction}>
          <Plus size={15} /> {action}
        </button>
      )}
    </div>
  );
}
