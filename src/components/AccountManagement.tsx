import { useEffect, useState } from 'react';
import { UsersRound } from 'lucide-react';
import {
  searchAdminAccounts,
  releaseSuspensionRecord,
  setAccountSuspended,
  type AccountStatus,
  type AdminAccount,
} from '../lib/admin';

function dateLabel(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function accountState(account: AdminAccount): string {
  if (account.protected) return 'Protected administrator';
  if (account.ban_source === 'changed') return 'Ban changed outside console';
  if (account.ban_source === 'external') return 'Suspended outside console';
  if (account.ban_source === 'console')
    return account.suspended ? 'Suspended by console' : 'Console ban expired';
  return account.confirmed ? 'Confirmed' : 'Unconfirmed';
}

export function AccountManagement({
  refreshVersion,
  onRefresh,
}: {
  refreshVersion: number;
  onRefresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<AccountStatus>('all');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof searchAdminAccounts>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    setResult(null);
    setLoading(true);
    setError('');
    const timer = window.setTimeout(
      () => {
        void searchAdminAccounts(query.trim(), status, page * 25)
          .then(
            (next) => {
              if (active) setResult(next);
            },
            (reason: unknown) => {
              if (active) setError(reason instanceof Error ? reason.message : 'Could not search accounts.');
            },
          )
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, status, page, refreshVersion]);

  async function changeAccount(account: AdminAccount) {
    if (working || account.protected || !['none', 'console'].includes(account.ban_source)) return;
    const suspend = account.ban_source === 'none';
    const name = account.email || account.id;
    if (
      !window.confirm(
        suspend
          ? `Suspend ${name}? New sign-ins, token refreshes, and MYTHOS cloud access will be blocked. In-flight requests may finish; existing public links and local copies remain available. The Auth ban lasts up to 100 years unless reactivated. Nothing is deleted.`
          : `Reactivate ${name}? MYTHOS cloud access and sign-in can resume. Existing unexpired sessions may work again.`,
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      const changed = await setAccountSuspended(account, suspend);
      setFeedback(
        changed.changed
          ? `${name} was ${suspend ? 'suspended' : 'reactivated'}.`
          : `${name} was already suspended.`,
      );
      onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update the account.');
    } finally {
      setWorking(false);
    }
  }

  async function releaseRecord(account: AdminAccount) {
    if (working || account.protected || account.ban_source !== 'changed') return;
    const name = account.email || account.id;
    if (
      !window.confirm(
        `Release the console suspension record for ${name}? This does not change their Supabase Auth ban, sessions, or archives. First verify the account in Supabase Auth.`,
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      await releaseSuspensionRecord(account);
      setFeedback(`Released the console suspension record for ${name}; its Auth ban was not changed.`);
      onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not release the console record.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="settings-card" aria-labelledby="admin-accounts">
      <div className="settings-title">
        <span className="settings-icon">
          <UsersRound size={19} />
        </span>
        <div>
          <h2 id="admin-accounts">Account management</h2>
          <p>Search all registered accounts by email. Archive contents are never shown.</p>
        </div>
      </div>
      <div className="admin-account-filters">
        <label className="field">
          <span>Search accounts</span>
          <input
            type="search"
            maxLength={100}
            value={query}
            disabled={working}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder="Search email"
          />
        </label>
        <label className="field">
          <span>Account status</span>
          <select
            value={status}
            disabled={working}
            onChange={(event) => {
              setStatus(event.target.value as AccountStatus);
              setPage(0);
            }}
          >
            <option value="all">All statuses</option>
            <option value="confirmed">Confirmed</option>
            <option value="unconfirmed">Unconfirmed</option>
            <option value="suspended">Suspended</option>
          </select>
        </label>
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
      {loading && (
        <p className="settings-description" role="status">
          Searching accounts…
        </p>
      )}
      {result && result.items.length > 0 ? (
        <>
          <div className="admin-table-wrap" role="region" aria-label="Account search results" tabIndex={0}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Status</th>
                  <th scope="col">Joined</th>
                  <th scope="col">Last sign in</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((account) => {
                  const canChange = !account.protected && ['none', 'console'].includes(account.ban_source);
                  const label = account.email || account.id;
                  return (
                    <tr key={account.id}>
                      <td>
                        {account.email || 'No email'}
                        <small className="admin-account-id">{account.id}</small>
                      </td>
                      <td>
                        {accountState(account)}
                        {account.ban_source === 'console' && account.banned_until && (
                          <small className="admin-account-id">Until {dateLabel(account.banned_until)}</small>
                        )}
                      </td>
                      <td>{dateLabel(account.created_at)}</td>
                      <td>{dateLabel(account.last_sign_in_at)}</td>
                      <td>
                        {canChange ? (
                          <button
                            className="button button-subtle admin-account-action"
                            disabled={working || loading}
                            aria-label={`${account.ban_source === 'console' ? 'Reactivate' : 'Suspend'} ${label}`}
                            onClick={() => void changeAccount(account)}
                          >
                            {account.ban_source === 'console' ? 'Reactivate' : 'Suspend'}
                          </button>
                        ) : account.ban_source === 'changed' && !account.protected ? (
                          <button
                            className="button button-subtle admin-account-action"
                            disabled={working || loading}
                            aria-label={`Release suspension record for ${label}`}
                            onClick={() => void releaseRecord(account)}
                          >
                            Release record
                          </button>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="admin-pagination">
            <span>Page {page + 1} · up to 25 accounts</span>
            <div>
              <button
                className="button button-subtle"
                disabled={working || page === 0}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <button
                className="button button-subtle"
                disabled={working || !result.has_more || (page + 1) * 25 > 1_000_000}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      ) : result ? (
        <>
          <p className="settings-description">No accounts match these filters.</p>
          {page > 0 && (
            <button className="button button-subtle" onClick={() => setPage(page - 1)}>
              Previous page
            </button>
          )}
        </>
      ) : null}
      <p className="assistant-note">
        Suspension blocks new sign-ins, token refreshes, and new MYTHOS cloud requests, including requests
        with an unexpired token. The Auth ban lasts up to 100 years unless reactivated. In-flight requests can
        finish. Public links and local copies remain available; sessions are not revoked and may work again
        after reactivation. Bans changed outside this console require review in Supabase Auth. A changed
        console record can then be released without changing the ban. The administrator is protected. Account
        deletion is not available.
      </p>
    </section>
  );
}
