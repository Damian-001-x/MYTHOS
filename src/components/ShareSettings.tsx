import { useEffect, useRef, useState } from 'react';
import { Copy, Link2, RefreshCw } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import { displayType, type Workspace } from '../lib/archive';
import { createShare, listShares, revokeShare, shareUrl, type ShareInfo } from '../lib/sharing';

export function ShareSettings({
  workspace,
  cloud,
  storageBlocked,
}: {
  workspace: Workspace;
  cloud: CloudArchive;
  storageBlocked: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [images, setImages] = useState(false);
  const [expiry, setExpiry] = useState(7);
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const identity =
    cloud.active && cloud.session?.user.id === cloud.active.userId
      ? `${cloud.session.user.id}:${cloud.active.id}`
      : '';
  const identityRef = useRef(identity);
  const listVersion = useRef(0);
  identityRef.current = identity;
  const activeId = identity ? cloud.active?.id : undefined;
  const entries = workspace.entries.filter((entry) => !entry.archivedAt);
  const visible = entries
    .filter((entry) =>
      `${entry.title} ${displayType(entry)}`.toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
    )
    .slice(0, 50);
  const selectedEntries = entries.filter((entry) => selected.includes(entry.id));
  const canPublish =
    !!identity &&
    !working &&
    !cloud.busy &&
    !cloud.saving &&
    !cloud.dirty &&
    !cloud.paused &&
    !storageBlocked;

  async function refresh(id: string, expectedIdentity: string) {
    const request = ++listVersion.current;
    try {
      const result = await listShares(id);
      if (identityRef.current === expectedIdentity && listVersion.current === request) {
        setShares(result);
        setLoadedFor(expectedIdentity);
      }
    } catch (reason) {
      if (identityRef.current === expectedIdentity && listVersion.current === request) {
        setError(reason instanceof Error ? reason.message : 'Could not load share links.');
        setLoadedFor(expectedIdentity);
      }
    }
  }

  useEffect(() => {
    setSelected([]);
    setFilter('');
    setShares([]);
    setLoadedFor('');
    setError('');
    setNotice('');
    if (!activeId || !identity) return;
    void refresh(activeId, identity);
    return () => {
      listVersion.current += 1;
    };
  }, [activeId, identity]);

  async function publish() {
    const link = cloud.active;
    if (!link || !canPublish || !selectedEntries.length || selectedEntries.length > 100) return;
    if (
      !window.confirm(
        `Create a read-only link to ${selectedEntries.length} selected ${selectedEntries.length === 1 ? 'entry' : 'entries'}? Anyone with the link can read, copy, and redistribute their full contents. Other entries and revision history are not included.`,
      )
    )
      return;
    listVersion.current += 1;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const result = await createShare(
        link.id,
        link.revision,
        selectedEntries.map((entry) => entry.id),
        images,
        expiry,
      );
      if (identityRef.current !== identity) return;
      setShares((current) => [result, ...current]);
      setLoadedFor(identity);
      setSelected([]);
      setNotice('Your read-only snapshot is ready. Copy its link below.');
      void refresh(link.id, identity);
    } catch (reason) {
      if (identityRef.current === identity)
        setError(reason instanceof Error ? reason.message : 'Could not create the share link.');
    } finally {
      setWorking(false);
    }
  }

  async function revoke(share: ShareInfo) {
    if (
      !window.confirm(
        'Revoke this link? It will stop working, but copies already downloaded by readers cannot be recalled.',
      )
    )
      return;
    listVersion.current += 1;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      await revokeShare(share.id);
      if (identityRef.current !== identity) return;
      setShares((current) => current.filter((item) => item.id !== share.id));
      setNotice('The link has been revoked.');
    } catch (reason) {
      if (identityRef.current === identity)
        setError(reason instanceof Error ? reason.message : 'Could not revoke the share link.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="settings-card share-settings" aria-labelledby="sharing-heading">
      <div className="settings-title">
        <span className="settings-icon">
          <Link2 size={19} />
        </span>
        <div>
          <h2 id="sharing-heading">Read-only sharing</h2>
          <p>Invite readers into a carefully chosen part of your world.</p>
        </div>
      </div>
      {!identity ? (
        <p className="settings-description">
          Connect a private cloud universe to create or manage read-only snapshot links. Nothing is shared by
          default.
        </p>
      ) : (
        <>
          <p className="settings-description">
            Anyone with a link can read, copy, and redistribute the selected entries. Your universe name and
            each selected entry’s full notes, aliases, tags, structured details, dates and status are
            included. Text may mention other entries. Unselected entries, revision history, connections and
            saved views are not included.
          </p>
          <label className="field share-search">
            <span>Find entries to share</span>
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Search names or types"
            />
          </label>
          <div className="share-picker" role="group" aria-label="Select entries to share">
            {visible.map((entry) => (
              <label key={entry.id} className="share-option">
                <input
                  type="checkbox"
                  checked={selected.includes(entry.id)}
                  disabled={!selected.includes(entry.id) && selected.length >= 100}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked ? [...current, entry.id] : current.filter((id) => id !== entry.id),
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
          <p className="cloud-note">
            {selectedEntries.length} of 100 entries selected
            {selectedEntries.length ? `: ${selectedEntries.map((entry) => entry.title).join(', ')}` : '.'}
          </p>
          <label className="share-check">
            <input type="checkbox" checked={images} onChange={(event) => setImages(event.target.checked)} />{' '}
            Include selected cover images
          </label>
          <label className="field share-expiry">
            <span>Link expires</span>
            <select value={expiry} onChange={(event) => setExpiry(Number(event.target.value))}>
              <option value={1}>After 1 day</option>
              <option value={7}>After 7 days</option>
              <option value={30}>After 30 days</option>
              <option value={0}>Never (until revoked)</option>
            </select>
          </label>
          {!canPublish && (
            <p className="cloud-note">
              Sharing requires a connected, fully synced universe. Resolve any storage or sync warnings first.
            </p>
          )}
          <div className="settings-actions">
            <button
              className="button button-subtle"
              disabled={!canPublish || selectedEntries.length === 0}
              onClick={() => void publish()}
            >
              <Link2 size={15} /> Create read-only link
            </button>
          </div>
          <h3 className="cloud-list-heading">YOUR SHARE LINKS</h3>
          <button
            className="text-button"
            disabled={working || !activeId}
            onClick={() => {
              if (!activeId) return;
              setError('');
              void refresh(activeId, identity);
            }}
          >
            <RefreshCw size={14} /> Refresh share links
          </button>
          {loadedFor === identity && shares.length > 0 ? (
            <ul className="share-list">
              {shares.map((share) => (
                <li key={share.id}>
                  <div className="share-meta">
                    <strong>
                      {share.entry_count} {share.entry_count === 1 ? 'entry' : 'entries'}
                    </strong>
                    <small>
                      {share.expires_at
                        ? `Expires ${new Date(share.expires_at).toLocaleString()}`
                        : 'No expiry · revoke anytime'}
                    </small>
                  </div>
                  <label className="field">
                    <span className="sr-only">Read-only link for {share.entry_count} entries</span>
                    <input
                      readOnly
                      value={shareUrl(share.id)}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  </label>
                  <div className="settings-actions">
                    <button
                      className="text-button"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(shareUrl(share.id))
                          .then(() => setNotice('Link copied.'))
                          .catch(() => setNotice('Select and copy the link manually.'));
                        if (!navigator.clipboard) setNotice('Select and copy the link manually.');
                      }}
                    >
                      <Copy size={14} /> Copy link
                    </button>
                    <button
                      className="text-button cloud-delete"
                      disabled={working}
                      onClick={() => void revoke(share)}
                    >
                      Revoke link
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : loadedFor === identity ? (
            <p className="empty-inline">No share links yet.</p>
          ) : (
            <p className="empty-inline">Loading share links…</p>
          )}
          <p className="cloud-note">
            Links are snapshots, not live views. Revoke a link to stop future access; you cannot recall copies
            readers already saved. A share is limited to 100 entries and 10 MB.
          </p>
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
