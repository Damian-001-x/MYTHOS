import { useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCcw } from 'lucide-react';
import { DRAFT_EVENT, listDrafts, removeDraft, type RecoverableDraft, type StoredDraft } from '../lib/drafts';

function downloadDraft(draft: StoredDraft) {
  const url = URL.createObjectURL(new Blob([draft.raw], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mythos-local-draft.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DraftRecoverySettings({ onRecover }: { onRecover: (draft: RecoverableDraft) => void }) {
  const [drafts, setDrafts] = useState(listDrafts);
  const [error, setError] = useState('');
  const refresh = () => setDrafts(listDrafts());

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
        Drafts are private to this browser profile, not synced or included in backups. This list can include
        drafts from other local archives or accounts. Restoring here creates a new entry; it does not replace
        the original.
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
    </section>
  );
}
