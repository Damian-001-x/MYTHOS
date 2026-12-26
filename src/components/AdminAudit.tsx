import { useEffect, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { readAdminAudit, type AdminAuditItem, type AuditCategory } from '../lib/admin';

function actionLabel(item: AdminAuditItem): string {
  switch (item.action) {
    case 'suspend_account':
      return 'Suspended account';
    case 'reactivate_account':
      return 'Reactivated account';
    case 'release_suspension_record':
      return 'Released console suspension record';
    case 'cleanup_expired_shares':
      return `Removed ${item.affected} expired links`;
    case 'cleanup_stale_ai_usage':
      return `Removed ${item.affected} old usage rows`;
    case 'pause_ai_requests':
      return 'Paused new AI requests';
    case 'resume_ai_requests':
      return 'Resumed AI requests';
    case 'update_ai_limits':
      return `Updated limits: ${item.details.account_limit ?? '—'} per account / ${item.details.global_limit ?? '—'} global`;
    case 'enable_ai_provider':
      return `Enabled ${item.details.provider ?? 'AI provider'}`;
    case 'disable_ai_provider':
      return `Paused ${item.details.provider ?? 'AI provider'}`;
    case 'configure_ai_slot':
      return `Configured ${item.details.provider ?? 'AI provider'} slot`;
    case 'remove_ai_slot':
      return `Removed ${item.details.provider ?? 'AI provider'} slot`;
    default:
      return 'Administrative action';
  }
}

export function AdminAudit({ refreshVersion }: { refreshVersion: number }) {
  const [category, setCategory] = useState<AuditCategory>('all');
  const [items, setItems] = useState<AdminAuditItem[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    setItems([]);
    setNextBefore(null);
    setLoading(true);
    setLoadingMore(false);
    setError('');
    void readAdminAudit(null, category)
      .then(
        (page) => {
          if (generation.current === current) {
            setItems(page.items);
            setNextBefore(page.next_before);
          }
        },
        (reason: unknown) => {
          if (generation.current === current)
            setError(reason instanceof Error ? reason.message : 'Could not load audit history.');
        },
      )
      .finally(() => {
        if (generation.current === current) setLoading(false);
      });
    return () => {
      generation.current += 1;
    };
  }, [category, refreshVersion]);

  async function loadMore() {
    if (!nextBefore || loading || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true);
    setError('');
    try {
      const page = await readAdminAudit(nextBefore, category);
      if (generation.current === current) {
        setItems((previous) => [...previous, ...page.items]);
        setNextBefore(page.next_before);
      }
    } catch (reason) {
      if (generation.current === current)
        setError(reason instanceof Error ? reason.message : 'Could not load older activity.');
    } finally {
      if (generation.current === current) setLoadingMore(false);
    }
  }

  return (
    <section className="settings-card" aria-labelledby="admin-audit">
      <div className="settings-title">
        <span className="settings-icon">
          <Clock3 size={19} />
        </span>
        <div>
          <h2 id="admin-audit">Audit history</h2>
          <p>Recorded console actions.</p>
        </div>
      </div>
      <label className="field admin-audit-filter">
        <span>Activity category</span>
        <select value={category} onChange={(event) => setCategory(event.target.value as AuditCategory)}>
          <option value="all">All activity</option>
          <option value="accounts">Accounts</option>
          <option value="maintenance">Maintenance</option>
          <option value="ai">AI controls</option>
        </select>
      </label>
      {error && (
        <p className="assistant-error" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="settings-description" role="status">
          Loading activity…
        </p>
      ) : items.length ? (
        <ol className="admin-audit">
          {items.map((item) => (
            <li key={item.id}>
              <strong>{actionLabel(item)}</strong>
              {item.target_user_id && <span>Account: {item.target_email || item.target_user_id}</span>}
              <span>
                By {item.actor_email || 'an unavailable account'} ·{' '}
                {new Date(item.created_at).toLocaleString()}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="settings-description">No actions recorded for this category.</p>
      )}
      {nextBefore && (
        <button className="button button-subtle" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? 'Loading…' : 'Load older activity'}
        </button>
      )}
      <p className="assistant-note">
        Account emails reflect their current value. The audit does not include private archives, share tokens,
        prompts, or provider keys.
      </p>
    </section>
  );
}
