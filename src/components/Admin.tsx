import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  Clock3,
  Database,
  Link2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import {
  aggregateForAssistant,
  cleanupExpiredShares,
  readAdminOverview,
  setAiEnabled,
  type AdminOverview,
} from '../lib/admin';
import { AssistantRequest } from './Assistant';
import { AiAdministration } from './AiAdministration';
import { HoldToConfirm } from './HoldToConfirm';

type Access = { allowed: boolean; checking: boolean; error: boolean; retry: () => void };

function dateLabel(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function downloadReport(overview: AdminOverview) {
  const url = URL.createObjectURL(new Blob([aggregateForAssistant(overview)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mythos-operations-snapshot.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AdminPage({ cloud, access }: { cloud: CloudArchive; access: Access }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [aiContext, setAiContext] = useState('');
  const [accountQuery, setAccountQuery] = useState('');
  const [accountStatus, setAccountStatus] = useState('all');
  const accountId = cloud.session?.user.id;

  useEffect(() => {
    if (!access.allowed || !accountId) return;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      if (active) setLoading(true);
      try {
        const snapshot = await readAdminOverview();
        if (active) {
          setOverview(snapshot);
          setError('');
        }
      } catch (reason) {
        if (active) {
          setOverview(null);
          setAiContext('');
          setError(reason instanceof Error ? reason.message : 'Could not load the administrative snapshot.');
        }
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    }
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [access.allowed, accountId, refreshVersion]);

  async function cleanup(confirmedByHold = false) {
    if (working || !access.allowed || !overview?.expired_shares) return;
    if (
      !confirmedByHold &&
      !window.confirm(
        'Permanently remove ALL expired share links across accounts? These links are already unreadable. Active links and archives are not changed.',
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      const removed = await cleanupExpiredShares();
      setFeedback(`Removed ${removed} expired ${removed === 1 ? 'link' : 'links'}.`);
      setRefreshVersion((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not remove expired links.');
    } finally {
      setWorking(false);
    }
  }

  async function toggleAi() {
    if (working || !access.allowed || !overview) return;
    const enabled = !overview.ai_enabled;
    if (
      !window.confirm(
        enabled
          ? 'Resume new AI requests for confirmed accounts, subject to the existing daily limits?'
          : 'Pause new AI requests for all accounts? Requests already sent to the provider may still finish.',
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      const next = await setAiEnabled(enabled);
      setFeedback(next ? 'New AI requests are enabled.' : 'New AI requests are paused.');
      setRefreshVersion((value) => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update AI access.');
    } finally {
      setWorking(false);
    }
  }

  if (!access.allowed) {
    return (
      <div className="page-heading admin-denied">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> ADMINISTRATION
          </p>
          <h1>Admin access</h1>
          <p className="page-subtitle" role="status">
            {access.checking
              ? 'Checking administrator access…'
              : access.error
                ? 'Administrator access could not be verified.'
                : 'A verified administrator account is required.'}
          </p>
          {access.error && (
            <button className="button button-subtle" onClick={access.retry}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  const visibleAccounts =
    overview?.recent_accounts.filter((account) => {
      const matchesQuery = (account.email || '').toLowerCase().includes(accountQuery.trim().toLowerCase());
      const matchesStatus =
        accountStatus === 'all' || (accountStatus === 'confirmed' ? account.confirmed : !account.confirmed);
      return matchesQuery && matchesStatus;
    }) ?? [];

  const stats = overview
    ? [
        {
          label: 'Accounts',
          value: overview.accounts,
          note: `${overview.confirmed_accounts} confirmed`,
          icon: UsersRound,
        },
        {
          label: 'Cloud universes',
          value: overview.universes,
          note: `${overview.updates_24h} updated in 24h`,
          icon: Database,
        },
        { label: 'Entries', value: overview.entries, note: 'Across private cloud archives', icon: Activity },
        {
          label: 'Active shares',
          value: overview.active_shares,
          note: `${overview.expired_shares} expired`,
          icon: Link2,
        },
      ]
    : [];

  return (
    <>
      <div className="page-heading admin-heading">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> THE STEWARD’S DESK
          </p>
          <h1>
            Admin <em>console.</em>
          </h1>
          <p className="page-subtitle">A private operational view of the Codex.</p>
        </div>
        <button
          className="button button-subtle"
          disabled={loading}
          onClick={() => setRefreshVersion((value) => value + 1)}
        >
          <RefreshCw className={loading ? 'spin' : ''} size={15} /> Refresh snapshot
        </button>
      </div>
      <div className="admin-status" role="status">
        <span className={overview ? 'admin-status-dot' : 'admin-status-dot warning'} />
        {overview
          ? `Database snapshot received ${dateLabel(overview.generated_at)}. Refreshes every minute while this page is visible.`
          : loading
            ? 'Checking the database…'
            : 'No current database snapshot.'}
      </div>
      {error && (
        <p className="assistant-error" role="alert">
          {error}
        </p>
      )}
      {feedback && (
        <p className="admin-feedback" role="status">
          {feedback}
        </p>
      )}
      {!overview && loading && (
        <div className="admin-stats admin-skeleton" aria-hidden="true">
          {[0, 1, 2, 3].map((item) => (
            <div className="admin-stat" key={item}>
              <span />
              <strong />
              <small />
            </div>
          ))}
        </div>
      )}
      {overview && (
        <>
          <div className="admin-stats snapshot-handoff">
            {stats.map(({ label, value, note, icon: Icon }) => (
              <section key={label} className="admin-stat">
                <div>
                  <span>{label}</span>
                  <Icon size={17} />
                </div>
                <strong>{value.toLocaleString()}</strong>
                <small>{note}</small>
              </section>
            ))}
          </div>
          <div className="admin-command-strip">
            <ShieldCheck size={18} />
            <span>
              <strong>Steward access verified</strong>{' '}
              <small>Controls are checked by the database and recorded in the audit trail.</small>
            </span>
            <span className="admin-command-label">POINT-IN-TIME SNAPSHOT</span>
          </div>
          <div className="admin-columns">
            <div className="admin-main">
              <AiAdministration
                overview={overview}
                cloud={cloud}
                refreshVersion={refreshVersion}
                onRefresh={() => setRefreshVersion((value) => value + 1)}
              />
              <section className="settings-card" aria-labelledby="admin-accounts">
                <div className="settings-title">
                  <span className="settings-icon">
                    <UsersRound size={19} />
                  </span>
                  <div>
                    <h2 id="admin-accounts">Recent accounts</h2>
                    <p>The latest 20 registered accounts, not their archive contents.</p>
                  </div>
                </div>
                {overview.recent_accounts.length > 0 && (
                  <div className="admin-account-filters">
                    <label className="field">
                      <span>Search recent accounts</span>
                      <input
                        type="search"
                        value={accountQuery}
                        onChange={(event) => setAccountQuery(event.target.value)}
                        placeholder="Search email"
                      />
                    </label>
                    <label className="field">
                      <span>Account status</span>
                      <select
                        value={accountStatus}
                        onChange={(event) => setAccountStatus(event.target.value)}
                      >
                        <option value="all">All statuses</option>
                        <option value="confirmed">Confirmed</option>
                        <option value="unconfirmed">Unconfirmed</option>
                      </select>
                    </label>
                  </div>
                )}
                {visibleAccounts.length ? (
                  <div className="admin-table-wrap" role="region" aria-label="Recent accounts" tabIndex={0}>
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th scope="col">Account</th>
                          <th scope="col">Status</th>
                          <th scope="col">Joined</th>
                          <th scope="col">Last sign in</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleAccounts.map((account, index) => (
                          <tr key={`${account.email}-${account.created_at}-${index}`}>
                            <td>{account.email || 'No email'}</td>
                            <td>{account.confirmed ? 'Confirmed' : 'Unconfirmed'}</td>
                            <td>{dateLabel(account.created_at)}</td>
                            <td>{dateLabel(account.last_sign_in_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="settings-description">
                    {overview.recent_accounts.length
                      ? 'No recent accounts match these filters.'
                      : 'No accounts yet.'}
                  </p>
                )}
                <p className="assistant-note">
                  Account suspension, deletion, and role management are not available in this console.
                </p>
              </section>
              <section className="settings-card" aria-labelledby="admin-operations">
                <div className="settings-title">
                  <span className="settings-icon">
                    <Activity size={19} />
                  </span>
                  <div>
                    <h2 id="admin-operations">Operational tools</h2>
                    <p>Manual actions are checked and recorded by the database.</p>
                  </div>
                </div>
                <div className="admin-tool">
                  <div>
                    <strong>Expired share links</strong>
                    <p>
                      {overview.expired_shares} expired links are no longer readable. Removing them frees
                      their owners’ share slots.
                    </p>
                    <p id="admin-cleanup-hint">
                      Hold for one second and release to confirm, or activate once to review a confirmation.
                      Drag away before releasing to cancel.
                    </p>
                  </div>
                  <HoldToConfirm
                    disabled={working || overview.expired_shares === 0}
                    describedBy="admin-cleanup-hint"
                    onHold={() => void cleanup(true)}
                    onReview={() => void cleanup()}
                  >
                    Remove expired links
                  </HoldToConfirm>
                </div>
                <div className="admin-tool">
                  <div>
                    <strong>AI request access</strong>
                    <p>
                      New requests are {overview.ai_enabled ? 'enabled' : 'paused'}. Already-sent requests may
                      still finish.
                    </p>
                  </div>
                  <button className="button button-subtle" disabled={working} onClick={() => void toggleAi()}>
                    {overview.ai_enabled ? 'Pause new AI requests' : 'Resume AI requests'}
                  </button>
                </div>
                <div className="admin-tool">
                  <div>
                    <strong>Aggregate report</strong>
                    <p>Download counts only. Account emails and private lore are excluded.</p>
                  </div>
                  <button className="button button-subtle" onClick={() => downloadReport(overview)}>
                    <ArrowDownToLine size={15} /> Export snapshot
                  </button>
                </div>
              </section>
              <section className="settings-card" aria-labelledby="admin-ai">
                <div className="settings-title">
                  <span className="settings-icon">
                    <Sparkles size={19} />
                  </span>
                  <div>
                    <h2 id="admin-ai">AI operations review</h2>
                    <p>Optional, on-demand review of aggregate counts only.</p>
                  </div>
                </div>
                <p className="settings-description">
                  No accounts, emails, share links, or private lore are included. AI cannot see service uptime
                  or take actions. A provider must be configured before requests can succeed.
                </p>
                <button
                  className="button button-subtle"
                  onClick={() => setAiContext(aggregateForAssistant(overview))}
                >
                  Prepare this snapshot for review
                </button>
                {aiContext && (
                  <AssistantRequest
                    cloud={cloud}
                    context={aiContext}
                    initialQuestion="Review these point-in-time counts and suggest practical checks for the administrator. Do not infer uptime or incidents."
                    availabilityVersion={refreshVersion}
                  />
                )}
              </section>
            </div>
            <aside className="admin-side">
              <section className="settings-card">
                <div className="settings-title">
                  <span className="settings-icon">
                    <ShieldCheck size={19} />
                  </span>
                  <div>
                    <h2>Signals</h2>
                    <p>Based only on this snapshot.</p>
                  </div>
                </div>
                <ul className="admin-signals">
                  <li>
                    <span className="admin-status-dot" /> Database responded to this check.
                  </li>
                  <li>
                    <span
                      className={overview.expired_shares ? 'admin-status-dot warning' : 'admin-status-dot'}
                    />{' '}
                    {overview.expired_shares
                      ? `${overview.expired_shares} expired links can be cleaned up.`
                      : 'No expired links to clean up.'}
                  </li>
                  <li>
                    <span
                      className={
                        !overview.ai_enabled ||
                        overview.ai_requests_today >= Math.ceil(overview.ai_global_limit * 0.9)
                          ? 'admin-status-dot warning'
                          : 'admin-status-dot'
                      }
                    />{' '}
                    {overview.ai_enabled
                      ? `${overview.ai_requests_today}/${overview.ai_global_limit} AI request claims today (UTC).`
                      : 'New AI requests are paused.'}
                  </li>
                </ul>
                <p className="assistant-note">
                  This is not continuous uptime, error, or security monitoring. The checks run only while this
                  page is open.
                </p>
              </section>
              <section className="settings-card">
                <div className="settings-title">
                  <span className="settings-icon">
                    <Clock3 size={19} />
                  </span>
                  <div>
                    <h2>Admin activity</h2>
                    <p>Cleanup and AI access changes.</p>
                  </div>
                </div>
                {overview.recent_actions.length ? (
                  <ul className="admin-audit">
                    {overview.recent_actions.map((action, index) => (
                      <li key={`${action.created_at}-${index}`}>
                        <strong>
                          {action.action === 'cleanup_expired_shares'
                            ? `Removed ${action.affected} expired links`
                            : action.action === 'pause_ai_requests'
                              ? 'Paused new AI requests'
                              : action.action === 'resume_ai_requests'
                                ? 'Resumed AI requests'
                                : action.action === 'update_ai_limits'
                                  ? `Updated limits: ${action.details.account_limit ?? '—'} per account / ${action.details.global_limit ?? '—'} global`
                                  : action.action === 'enable_ai_provider' ||
                                      action.action === 'disable_ai_provider'
                                    ? `${action.action === 'enable_ai_provider' ? 'Enabled' : 'Paused'} ${action.details.provider ?? 'AI provider'}`
                                    : action.action === 'configure_ai_slot' ||
                                        action.action === 'remove_ai_slot'
                                      ? `${action.action === 'configure_ai_slot' ? 'Configured' : 'Removed'} ${action.details.provider ?? 'AI provider'} slot`
                                      : 'Administrative action'}
                        </strong>
                        <span>{dateLabel(action.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="settings-description">No actions recorded.</p>
                )}
              </section>
            </aside>
          </div>
        </>
      )}
    </>
  );
}
