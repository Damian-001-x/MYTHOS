import { useEffect, useRef, useState } from 'react';
import { Copy, Globe2, RefreshCw } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import { displayType, type Workspace } from '../lib/archive';
import {
  getMyPublication,
  publicationUrl,
  publishUniverse,
  unpublishUniverse,
  type Publication,
} from '../lib/publications';

type Review = {
  workspace: Workspace;
  identity: string;
  revision: number;
  publicationVersion: string | null;
  title: string;
  description: string;
  images: boolean;
  ids: string;
};

export function PublicPublishing({
  workspace,
  cloud,
  storageBlocked,
}: {
  workspace: Workspace;
  cloud: CloudArchive;
  storageBlocked: boolean;
}) {
  const [openedFor, setOpenedFor] = useState('');
  const [loadedFor, setLoadedFor] = useState('');
  const [publication, setPublication] = useState<Publication | null>(null);
  const [publicationVersion, setPublicationVersion] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [images, setImages] = useState(false);
  const [previewId, setPreviewId] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const identity =
    cloud.active && cloud.session?.user.id === cloud.active.userId
      ? `${cloud.session.user.id}:${cloud.active.id}`
      : '';
  const identityRef = useRef(identity);
  const requestVersion = useRef(0);
  identityRef.current = identity;
  const activeId = identity ? cloud.active?.id : undefined;
  const expanded = !!identity && openedFor === identity;
  const entries = workspace.entries.filter((entry) => !entry.archivedAt);
  const visible = entries
    .filter((entry) =>
      `${entry.title} ${displayType(entry)}`.toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
    )
    .slice(0, 50);
  const selectedEntries = entries.filter((entry) => selected.includes(entry.id));
  const selectedIds = JSON.stringify(selectedEntries.map((entry) => entry.id));
  const preview = selectedEntries.find((entry) => entry.id === previewId) ?? selectedEntries[0];
  const currentRevision = cloud.active?.revision;
  const reviewed =
    !!review &&
    review.workspace === workspace &&
    review.identity === identity &&
    review.revision === currentRevision &&
    review.publicationVersion === publicationVersion &&
    review.title === title &&
    review.description === description &&
    review.images === images &&
    review.ids === selectedIds;
  const canPublish =
    !!identity &&
    loadedFor === identity &&
    !working &&
    !cloud.busy &&
    !cloud.saving &&
    !cloud.dirty &&
    !cloud.paused &&
    !storageBlocked &&
    !!title.trim() &&
    selectedEntries.length > 0 &&
    selectedEntries.length <= 100 &&
    reviewed;

  async function refresh(id: string, expectedIdentity: string, initialize: boolean) {
    const request = ++requestVersion.current;
    setWorking(true);
    setError('');
    try {
      const result = await getMyPublication(id);
      if (identityRef.current !== expectedIdentity || requestVersion.current !== request) return;
      setPublication(result.publication);
      setPublicationVersion(result.version);
      setLoadedFor(expectedIdentity);
      if (initialize) {
        setTitle(result.publication?.title ?? '');
        setDescription(result.publication?.description ?? '');
      }
    } catch (reason) {
      if (identityRef.current === expectedIdentity && requestVersion.current === request)
        setError(reason instanceof Error ? reason.message : 'Could not load public-page settings.');
    } finally {
      if (identityRef.current === expectedIdentity && requestVersion.current === request) setWorking(false);
    }
  }

  useEffect(() => {
    setOpenedFor('');
    setLoadedFor('');
    setPublication(null);
    setPublicationVersion(null);
    setTitle('');
    setDescription('');
    setSelected([]);
    setFilter('');
    setImages(false);
    setPreviewId('');
    setReview(null);
    setError('');
    setNotice('');
    setWorking(false);
    requestVersion.current += 1;
  }, [identity]);
  useEffect(() => {
    if (!expanded || !activeId || !identity) return;
    void refresh(activeId, identity, true);
    return () => {
      requestVersion.current += 1;
    };
  }, [activeId, identity, expanded]);

  async function publish() {
    const link = cloud.active;
    if (!link || !canPublish) return;
    if (
      !window.confirm(
        `Publish ${selectedEntries.length} selected ${selectedEntries.length === 1 ? 'entry' : 'entries'} in a searchable public page? Anyone can read, copy and redistribute the selected content. Unpublishing cannot recall copies.`,
      )
    )
      return;
    const request = ++requestVersion.current;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const result = await publishUniverse(
        link.id,
        link.revision,
        publicationVersion,
        title.trim(),
        description,
        selectedEntries.map((entry) => entry.id),
        images,
      );
      if (identityRef.current !== identity || requestVersion.current !== request) return;
      setPublication(result);
      setPublicationVersion(result.version);
      setTitle(result.title);
      setDescription(result.description);
      setSelected([]);
      setReview(null);
      setNotice(
        'Your public snapshot is published. Later archive changes will not appear until you publish again.',
      );
    } catch (reason) {
      if (identityRef.current === identity && requestVersion.current === request)
        setError(reason instanceof Error ? reason.message : 'Could not publish this snapshot.');
    } finally {
      if (identityRef.current === identity && requestVersion.current === request) setWorking(false);
    }
  }

  async function unpublish() {
    if (!publication || working || !identity) return;
    if (
      !window.confirm(
        'Unpublish this page and remove it from the public directory? Copies already made by readers cannot be recalled.',
      )
    )
      return;
    const request = ++requestVersion.current;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const version = await unpublishUniverse(publication.id, publication.version);
      if (identityRef.current !== identity || requestVersion.current !== request) return;
      setPublication(null);
      setPublicationVersion(version);
      setReview(null);
      setNotice('The public page has been unpublished.');
    } catch (reason) {
      if (identityRef.current === identity && requestVersion.current === request)
        setError(reason instanceof Error ? reason.message : 'Could not unpublish this page.');
    } finally {
      if (identityRef.current === identity && requestVersion.current === request) setWorking(false);
    }
  }

  return (
    <section className="settings-card share-settings" aria-labelledby="public-publishing-heading">
      <div className="settings-title">
        <span className="settings-icon">
          <Globe2 size={19} />
        </span>
        <div>
          <h2 id="public-publishing-heading">Public universe page</h2>
          <p>Publish an explicitly selected, searchable reading copy.</p>
        </div>
      </div>
      {!identity ? (
        <p className="settings-description">
          Connect a private cloud universe to manage its public page. Nothing is published by default.
        </p>
      ) : !expanded ? (
        <>
          <p className="settings-description">
            Public pages are optional, separate from private share links, and discoverable by anyone.
          </p>
          <button type="button" className="button button-subtle" onClick={() => setOpenedFor(identity)}>
            <Globe2 size={15} /> Manage public page
          </button>
        </>
      ) : loadedFor !== identity ? (
        <>
          <p className="settings-description" role="status">
            {working ? 'Loading public-page settings…' : 'Public-page settings could not be loaded.'}
          </p>
          {!working && activeId && (
            <button
              type="button"
              className="text-button"
              onClick={() => void refresh(activeId, identity, true)}
            >
              Try again
            </button>
          )}
        </>
      ) : (
        <>
          <p className="settings-description">
            Anyone can find, read, copy and redistribute the public title, description and selected entries,
            including their full notes, structured details, aliases, tags, dates, status and IDs. Text may
            mention other private information. Unselected entries, revisions, connections, saved views and
            account details are not included. Choose covers separately. Publishing does not grant editing
            access.
          </p>
          {publication ? (
            <div className="public-current">
              <strong>Currently published: {publication.title}</strong>
              <small>
                {publication.entry_count} {publication.entry_count === 1 ? 'entry' : 'entries'} · updated{' '}
                {new Date(publication.updated_at).toLocaleString()}
              </small>
              <label className="field">
                <span>Public page link</span>
                <input
                  readOnly
                  value={publicationUrl(publication.id)}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
              <div className="settings-actions">
                <a
                  className="text-link"
                  href={publicationUrl(publication.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open public page ↗
                </a>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(publicationUrl(publication.id))
                      .then(() => setNotice('Public link copied.'))
                      .catch(() => setNotice('Select and copy the public link manually.'));
                    if (!navigator.clipboard) setNotice('Select and copy the public link manually.');
                  }}
                >
                  <Copy size={14} /> Copy public link
                </button>
                <button
                  type="button"
                  className="text-button cloud-delete"
                  disabled={working}
                  onClick={() => void unpublish()}
                >
                  Unpublish
                </button>
              </div>
            </div>
          ) : (
            <p className="empty-inline">This universe is not published.</p>
          )}
          <button
            type="button"
            className="text-button"
            disabled={working || !activeId}
            onClick={() => {
              if (activeId) void refresh(activeId, identity, false);
            }}
          >
            <RefreshCw size={14} /> Refresh public status
          </button>
          <div className="public-form">
            <label className="field">
              <span>Public title</span>
              <input
                maxLength={120}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="A title to show publicly"
              />
            </label>
            <label className="field">
              <span>Public description</span>
              <textarea
                maxLength={500}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="A short public introduction (optional)"
              />
            </label>
            <label className="field">
              <span>Find entries to publish</span>
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Search names or types"
              />
            </label>
            <div className="share-picker" role="group" aria-label="Select entries to publish">
              {visible.map((entry) => (
                <label key={entry.id} className="share-option">
                  <input
                    type="checkbox"
                    checked={selectedEntries.some((item) => item.id === entry.id)}
                    disabled={!selected.includes(entry.id) && selectedEntries.length >= 100}
                    onChange={(event) =>
                      setSelected((current) =>
                        event.target.checked
                          ? [...current, entry.id]
                          : current.filter((id) => id !== entry.id),
                      )
                    }
                  />
                  <span>
                    <strong>{entry.title}</strong>
                    <small>
                      {displayType(entry)} · {entry.status}
                    </small>
                  </span>
                </label>
              ))}
              {!visible.length && <p className="empty-inline">No matching active entries.</p>}
            </div>
            {entries.length > 50 && (
              <p className="cloud-note">Showing up to 50 matches. Search to find other entries.</p>
            )}
            <p className="cloud-note">{selectedEntries.length} of 100 entries selected.</p>
            <label className="share-check">
              <input type="checkbox" checked={images} onChange={(event) => setImages(event.target.checked)} />{' '}
              Include selected cover images
            </label>
            {preview && (
              <section className="public-review" aria-labelledby="public-review-heading">
                <h3 id="public-review-heading">Review selected entries</h3>
                <label className="field">
                  <span>Entry to review</span>
                  <select value={preview.id} onChange={(event) => setPreviewId(event.target.value)}>
                    {selectedEntries.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div
                  className="public-entry-preview"
                  tabIndex={0}
                  role="region"
                  aria-label="Selected entry details"
                >
                  <p>
                    <strong>Entry ID:</strong> {preview.id}
                  </p>
                  <p>
                    <strong>Type and status:</strong> {preview.type} · {preview.status}
                  </p>
                  <p>
                    <strong>Custom type:</strong> {preview.customType || '—'}
                  </p>
                  <p>
                    <strong>Summary:</strong> {preview.summary || '—'}
                  </p>
                  <p>
                    <strong>Aliases:</strong> {preview.aliases.join(', ') || '—'}
                  </p>
                  <p>
                    <strong>Tags:</strong> {preview.tags.join(', ') || '—'}
                  </p>
                  <p>
                    <strong>Date:</strong>{' '}
                    {[
                      preview.eventDate,
                      preview.eventEndDate,
                      preview.datePrecision,
                      preview.eventCalendar,
                      preview.eventEra,
                      preview.eventOrder === null ? '' : String(preview.eventOrder),
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </p>
                  <strong>Structured details</strong>
                  {preview.fields.length ? (
                    <dl>
                      {preview.fields.map((field, index) => (
                        <div key={`${field.label}-${index}`}>
                          <dt>{field.label}</dt>
                          <dd>{field.value || '—'}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p>—</p>
                  )}
                  <strong>Full notes (Markdown source)</strong>
                  <pre>{preview.body || '—'}</pre>
                  {images && preview.image && <img src={preview.image} alt="Selected cover preview" />}
                </div>
              </section>
            )}
            <label className="share-check">
              <input
                type="checkbox"
                disabled={!selectedEntries.length || !title.trim() || currentRevision === undefined}
                checked={reviewed}
                onChange={(event) =>
                  setReview(
                    event.target.checked && currentRevision !== undefined
                      ? {
                          workspace,
                          identity,
                          revision: currentRevision,
                          publicationVersion,
                          title,
                          description,
                          images,
                          ids: selectedIds,
                        }
                      : null,
                  )
                }
              />
              I have reviewed the public title, description and all selected entries, and understand they will
              be searchable and readable by anyone.
            </label>
            {!canPublish && (
              <p className="cloud-note">
                Publishing requires a reviewed selection and a fully synced cloud universe. Resolve any
                storage or sync warnings first.
              </p>
            )}
            <div className="settings-actions">
              <button
                type="button"
                className="button button-gold"
                disabled={!canPublish}
                onClick={() => void publish()}
              >
                <Globe2 size={15} /> {publication ? 'Update public snapshot' : 'Publish public snapshot'}
              </button>
            </div>
            <p className="cloud-note">
              One public snapshot per universe. It does not update automatically. Unpublishing stops future
              access but cannot recall copies. Existing bearer share links are unchanged.
            </p>
          </div>
        </>
      )}
      {error && (
        <p className="form-error cloud-feedback" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="cloud-feedback" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
