import { useEffect, useRef, useState } from 'react';
import { CloudUpload, Download, RefreshCw, RotateCcw } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import type { Workspace } from '../lib/archive';
import {
  deleteCloudDraft,
  listCloudDrafts,
  readCloudDraft,
  saveCloudDraft,
  type CloudDraft,
} from '../lib/cloud-drafts';
import { DRAFT_EVENT, listDrafts, removeDraft, type RecoverableDraft, type StoredDraft } from '../lib/drafts';

function downloadDraft(draft: StoredDraft) {
  const url = URL.createObjectURL(new Blob([draft.raw], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mythos-local-draft.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DraftRecoverySettings({
  onRecover,
  cloud,
  workspace,
  storageBlocked,
}: {
  onRecover: (draft: RecoverableDraft) => void;
  cloud: CloudArchive;
  workspace: Workspace;
  storageBlocked: boolean;
}) {
  const [drafts, setDrafts] = useState(listDrafts);
  const [error, setError] = useState('');
  const [cloudError, setCloudError] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const [copies, setCopies] = useState<{ userId: string; items: CloudDraft[] } | null>(null);
  const identity = cloud.session?.user.id ?? '';
  const current = useRef({ identity, workspace, blocked: storageBlocked || cloud.busy });
  const generation = useRef(0);
  const mounted = useRef(false);
  current.current = { identity, workspace, blocked: storageBlocked || cloud.busy };
  const isCurrent = (user: string, request: number) =>
    mounted.current && current.current.identity === user && generation.current === request;
  const refresh = () => setDrafts(listDrafts());
  const visibleCopies = copies?.userId === identity ? copies.items : null;

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith('mythos-codex.editor-draft.v1.')) refresh();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(DRAFT_EVENT, refresh);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(DRAFT_EVENT, refresh);
    };
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);
  useEffect(() => {
    generation.current += 1;
    setCopies(null);
    setCloudError('');
    setNotice('');
    setWorking(false);
  }, [identity]);

  async function loadCloud() {
    if (!identity || working) return;
    const request = generation.current;
    setWorking(true);
    setCloudError('');
    try {
      const result = await listCloudDrafts(identity);
      if (isCurrent(identity, request)) setCopies({ userId: identity, items: result });
    } catch (reason) {
      if (isCurrent(identity, request))
        setCloudError(reason instanceof Error ? reason.message : 'Could not load cloud recovery copies.');
    } finally {
      if (isCurrent(identity, request)) setWorking(false);
    }
  }

  async function upload(draft: StoredDraft) {
    if (!identity || !draft.value || working) return;
    if (
      !window.confirm(
        `Copy “${draft.value.form.title || 'Untitled draft'}” to the private cloud account ${cloud.session?.user.email || identity}? The full draft, including notes and its cover, will be stored there until you delete this copy. Local drafts can come from other archives or accounts.`,
      )
    )
      return;
    try {
      if (localStorage.getItem(draft.key) !== draft.raw) {
        setCloudError('This draft changed in another tab. Refresh local drafts and review it again.');
        return;
      }
    } catch {
      setCloudError('Could not check browser storage. No cloud copy was made.');
      return;
    }
    if (current.current.identity !== identity || !mounted.current) return;
    const request = generation.current;
    setWorking(true);
    setCloudError('');
    setNotice('');
    try {
      const saved = await saveCloudDraft(identity, draft.value);
      if (!isCurrent(identity, request)) return;
      setCopies((old) =>
        old?.userId === identity ? { userId: identity, items: [saved, ...old.items] } : old,
      );
      setNotice('A separate cloud recovery copy was saved. The local draft was not changed.');
    } catch (reason) {
      if (isCurrent(identity, request))
        setCloudError(reason instanceof Error ? reason.message : 'Could not save the cloud recovery copy.');
    } finally {
      if (isCurrent(identity, request)) setWorking(false);
    }
  }

  async function restore(copy: CloudDraft) {
    if (!identity || working || current.current.blocked) return;
    const expectedWorkspace = workspace;
    const request = generation.current;
    setWorking(true);
    setCloudError('');
    setNotice('');
    try {
      const value = await readCloudDraft(identity, copy.id);
      if (!isCurrent(identity, request)) return;
      if (!value) {
        setCloudError('This cloud copy is no longer available. Refresh the list.');
        return;
      }
      if (current.current.workspace !== expectedWorkspace || current.current.blocked) {
        setCloudError('The archive or storage state changed while loading. Nothing was restored; try again.');
        return;
      }
      if (
        !window.confirm(
          'Open this recovery copy as a new entry in the current universe? The original entry will not be changed. The cloud copy remains until you delete it.',
        )
      )
        return;
      if (
        !isCurrent(identity, request) ||
        current.current.workspace !== expectedWorkspace ||
        current.current.blocked
      )
        return;
      onRecover({ value });
    } catch (reason) {
      if (isCurrent(identity, request))
        setCloudError(reason instanceof Error ? reason.message : 'Could not read this cloud recovery copy.');
    } finally {
      if (isCurrent(identity, request)) setWorking(false);
    }
  }

  async function removeCloud(copy: CloudDraft) {
    if (
      !identity ||
      working ||
      !window.confirm(
        'Permanently delete this cloud recovery copy? Other copies and saved entries are not changed.',
      )
    )
      return;
    if (current.current.identity !== identity || !mounted.current) return;
    const request = generation.current;
    setWorking(true);
    setCloudError('');
    setNotice('');
    try {
      await deleteCloudDraft(identity, copy.id);
      if (!isCurrent(identity, request)) return;
      setCopies((old) =>
        old?.userId === identity ? { ...old, items: old.items.filter((item) => item.id !== copy.id) } : old,
      );
      setNotice('The cloud recovery copy was deleted.');
    } catch (reason) {
      if (isCurrent(identity, request))
        setCloudError(reason instanceof Error ? reason.message : 'Could not delete the cloud recovery copy.');
    } finally {
      if (isCurrent(identity, request)) setWorking(false);
    }
  }

  return (
    <section className="settings-card" aria-labelledby="draft-recovery-heading">
      <div className="settings-title">
        <span className="settings-icon">
          <RotateCcw size={19} />
        </span>
        <div>
          <h2 id="draft-recovery-heading">Local draft recovery</h2>
          <p>Find unfinished work saved in this browser.</p>
        </div>
      </div>
      <p className="settings-description">
        Local drafts are not synced automatically or included in backups. This list can include drafts from
        other local archives or accounts. Restoring here creates a new entry; it does not replace the
        original.
      </p>
      <button
        className="text-button"
        onClick={() => {
          setError('');
          refresh();
        }}
      >
        <RefreshCw size={14} /> Refresh local drafts
      </button>
      {drafts === null ? (
        <p className="form-error" role="alert">
          Browser storage is unavailable.
        </p>
      ) : drafts.length === 0 ? (
        <p className="empty-inline">No local drafts to recover.</p>
      ) : (
        <ul className="draft-list">
          {drafts.map((draft) => (
            <li key={draft.key}>
              <div>
                <strong>
                  {draft.value?.form.title || (draft.value ? 'Untitled draft' : 'Unreadable draft')}
                </strong>
                <small>
                  {draft.value
                    ? `${draft.value.entryId ? 'Existing entry draft' : 'New entry draft'} · ${new Date(draft.value.savedAt).toLocaleString()}`
                    : 'Download the recovery file before discarding it.'}
                </small>
              </div>
              <div className="settings-actions">
                {draft.value && (
                  <>
                    <button
                      className="text-button"
                      onClick={() => {
                        if (
                          !draft.value ||
                          !window.confirm(
                            'Open this draft as a new entry in the current universe? The original entry, if any, will not be changed.',
                          )
                        )
                          return;
                        onRecover({ value: draft.value, cleanup: { key: draft.key, raw: draft.raw } });
                      }}
                    >
                      Restore as new
                    </button>
                    {identity && (
                      <button className="text-button" disabled={working} onClick={() => void upload(draft)}>
                        <CloudUpload size={14} /> Copy to private cloud
                      </button>
                    )}
                  </>
                )}
                <button className="text-button" onClick={() => downloadDraft(draft)}>
                  <Download size={14} /> Download
                </button>
                <button
                  className="text-button cloud-delete"
                  onClick={() => {
                    if (!window.confirm('Permanently discard this local draft?')) return;
                    if (!removeDraft(draft.key, draft.raw))
                      setError(
                        'The draft changed in another tab or browser storage is unavailable. Refresh and review it again.',
                      );
                    refresh();
                  }}
                >
                  Discard
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="cloud-draft-recovery">
        <h3>Private cloud recovery copies</h3>
        <p className="settings-description">
          Copy a local draft to your signed-in account explicitly, then recover it on another device as a new
          entry. Copies include the entire draft and cover, remain until deleted, and are separate from saved
          archives and JSON backups. Up to 20 copies of 2 MB each; no automatic sync or cleanup.
        </p>
        {!identity ? (
          <p className="cloud-note">Sign in to manage cloud recovery copies.</p>
        ) : (
          <>
            <button className="text-button" disabled={working} onClick={() => void loadCloud()}>
              <RefreshCw size={14} />{' '}
              {visibleCopies ? 'Refresh cloud recovery copies' : 'Load cloud recovery copies'}
            </button>
            {working && (
              <p className="cloud-note" role="status">
                Working with cloud recovery…
              </p>
            )}
            {visibleCopies &&
              (visibleCopies.length ? (
                <ul className="draft-list">
                  {visibleCopies.map((copy) => (
                    <li key={copy.id}>
                      <div>
                        <strong>{copy.title || 'Untitled draft'}</strong>
                        <small>
                          Copied {new Date(copy.created_at).toLocaleString()} · draft saved{' '}
                          {new Date(copy.source_saved_at).toLocaleString()}
                        </small>
                      </div>
                      <div className="settings-actions">
                        <button
                          className="text-button"
                          disabled={working || storageBlocked || cloud.busy}
                          onClick={() => void restore(copy)}
                        >
                          Restore as new
                        </button>
                        <button
                          className="text-button cloud-delete"
                          disabled={working}
                          onClick={() => void removeCloud(copy)}
                        >
                          Delete cloud copy
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-inline">No cloud recovery copies.</p>
              ))}
          </>
        )}
        {cloudError && (
          <p className="form-error" role="alert">
            {cloudError}
          </p>
        )}
        {notice && (
          <p className="cloud-feedback" role="status">
            {notice}
          </p>
        )}
      </div>
    </section>
  );
}
