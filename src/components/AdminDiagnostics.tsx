import { useEffect, useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import {
  cleanupStaleAiUsage,
  readAdminDiagnostics,
  type AdminDiagnostics as Diagnostics,
} from '../lib/admin';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[unit]}`;
}

export function AdminDiagnostics({
  refreshVersion,
  onRefresh,
}: {
  refreshVersion: number;
  onRefresh: () => void;
}) {
  const [data, setData] = useState<Diagnostics | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void readAdminDiagnostics()
      .then(
        (next) => {
          if (active) {
            setData(next);
            setError('');
          }
        },
        (reason: unknown) => {
          if (active) {
            setData(null);
            setError(reason instanceof Error ? reason.message : 'Could not load diagnostics.');
          }
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshVersion]);

  async function cleanup() {
    if (working || loading || !data || data.stale_ai_user_rows + data.stale_ai_day_rows === 0) return;
    if (
      !window.confirm(
        'Permanently remove AI usage-count records older than 30 UTC days? Current and recent quota counts, accounts, archives, and share links are not changed. Prompts and responses are not stored in these records.',
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      const removed = await cleanupStaleAiUsage();
      setFeedback(
        `Removed ${removed.user_rows} account usage ${removed.user_rows === 1 ? 'row' : 'rows'} and ${removed.day_rows} daily budget ${removed.day_rows === 1 ? 'row' : 'rows'}.`,
      );
      onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not clean up old usage metadata.');
    } finally {
      setWorking(false);
    }
  }

  const metrics = data
    ? [
        ['Accounts signed in · 24h', data.recent_signins.toLocaleString()],
        ['Suspended accounts', data.suspended_accounts.toLocaleString()],
        ['Stored revisions', data.revisions.toLocaleString()],
        ['Saved views', data.saved_views.toLocaleString()],
        ['Links expiring · 7 days', data.shares_expiring_7d.toLocaleString()],
        ['Archive + share tables', formatBytes(data.archive_storage_bytes)],
      ]
    : [];

  return (
    <section className="settings-card" aria-labelledby="admin-diagnostics">
      <div className="settings-title">
        <span className="settings-icon">
          <ChartNoAxesCombined size={19} />
        </span>
        <div>
          <h2 id="admin-diagnostics">Diagnostics &amp; trends</h2>
          <p>Aggregate measurements, not continuous monitoring.</p>
        </div>
      </div>
      {error && (
        <p className="assistant-error" role="alert">
          {error}
        </p>
      )}
      {!data && loading && (
        <p className="settings-description" role="status">
          Loading diagnostics…
        </p>
      )}
      {data && (
        <>
          <div className="admin-diagnostics-grid">
            {metrics.map(([label, value]) => (
              <div className="admin-diagnostic" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <p className="assistant-note">
            Snapshot: {new Date(data.generated_at).toLocaleString()}. Storage is the physical size of archive
            and share tables, including indexes; it is not total database, backup, or billing usage.
          </p>
          <details className="admin-trends">
            <summary>View 14-day usage trends</summary>
            <p className="settings-description">
              UTC daily counts. Cloud archives count only those that still exist; AI counts are request
              claims, including failed provider requests. These are not uptime or error rates.
            </p>
            <div className="admin-table-wrap" role="region" aria-label="Daily usage trends" tabIndex={0}>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">UTC day</th>
                    <th scope="col">New accounts</th>
                    <th scope="col">New cloud archives</th>
                    <th scope="col">AI claims</th>
                  </tr>
                </thead>
                <tbody>
                  {data.history.map((day) => (
                    <tr key={day.day}>
                      <th scope="row">{day.day}</th>
                      <td>{day.accounts}</td>
                      <td>{day.archives}</td>
                      <td>{day.ai_claims}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <div className="admin-tool">
            <div>
              <strong>Old AI usage metadata</strong>
              <p>
                {data.stale_ai_user_rows} account rows and {data.stale_ai_day_rows} daily budget rows are
                older than 30 UTC days. The system also removes these after a later AI claim. No prompts are
                stored here.
              </p>
            </div>
            <button
              className="button button-subtle"
              disabled={working || loading || data.stale_ai_user_rows + data.stale_ai_day_rows === 0}
              onClick={() => void cleanup()}
            >
              Clean old usage
            </button>
          </div>
          {feedback && (
            <p className="admin-feedback" role="status">
              {feedback}
            </p>
          )}
        </>
      )}
    </section>
  );
}
