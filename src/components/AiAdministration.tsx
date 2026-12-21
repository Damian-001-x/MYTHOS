import { useEffect, useState, type FormEvent } from 'react';
import { BarChart3, Cpu, SlidersHorizontal } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import { setAiLimits, setAiProviderEnabled, type AdminOverview } from '../lib/admin';
import { aiProfiles, getAssistantAvailability, type AiAvailability, type AiProvider } from '../lib/assistant';
import { AiKeySlots } from './AiKeySlots';

const providers: { id: AiProvider; name: string; note: string }[] = [
  { id: 'gemini', name: 'Gemini', note: 'Primary and alternate Google models' },
  { id: 'openai', name: 'OpenAI', note: 'OpenAI model profile' },
  { id: 'anthropic', name: 'Claude', note: 'Anthropic model profile' },
];

export function AiAdministration({
  overview,
  cloud,
  refreshVersion,
  onRefresh,
}: {
  overview: AdminOverview;
  cloud: CloudArchive;
  refreshVersion: number;
  onRefresh: () => void;
}) {
  const [accountLimit, setAccountLimit] = useState(String(overview.ai_account_limit));
  const [globalLimit, setGlobalLimit] = useState(String(overview.ai_global_limit));
  const [availability, setAvailability] = useState<AiAvailability | null>(null);
  const [availabilityError, setAvailabilityError] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const sessionId = cloud.session?.user.id;
  const personal = Number(accountLimit);
  const global = Number(globalLimit);
  const validLimits =
    /^\d+$/.test(accountLimit) &&
    /^\d+$/.test(globalLimit) &&
    Number.isInteger(personal) &&
    personal >= 1 &&
    personal <= 10 &&
    Number.isInteger(global) &&
    global >= 1 &&
    global <= 100 &&
    personal <= global;
  const changedLimits = personal !== overview.ai_account_limit || global !== overview.ai_global_limit;
  const maximum = Math.max(1, ...overview.ai_usage_history.map((day) => day.requests));

  useEffect(() => {
    setAccountLimit(String(overview.ai_account_limit));
    setGlobalLimit(String(overview.ai_global_limit));
  }, [overview.ai_account_limit, overview.ai_global_limit]);

  useEffect(() => {
    let active = true;
    setAvailability(null);
    setAvailabilityError('');
    if (sessionId) {
      getAssistantAvailability(sessionId)
        .then((result) => {
          if (active) setAvailability(result);
        })
        .catch(() => {
          if (active) setAvailabilityError('Server model configuration could not be checked.');
        });
    }
    return () => {
      active = false;
    };
  }, [sessionId, refreshVersion]);

  async function saveLimits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || !validLimits || !changedLimits) return;
    if (
      !window.confirm(
        `Set the daily AI limits to ${personal} per account and ${global} globally? Existing claims still count today; new claims stop once either limit is reached.`,
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      await setAiLimits(personal, global);
      setFeedback('Daily AI limits updated.');
      onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update AI limits.');
    } finally {
      setWorking(false);
    }
  }

  async function toggleProvider(provider: AiProvider, name: string) {
    if (working) return;
    const enabled = !overview.ai_providers[provider];
    if (
      !window.confirm(
        enabled
          ? `Enable ${name} for new AI requests, subject to the global pause and daily limits? A server configuration is still required.`
          : `Pause ${name} for all new AI requests? Requests already sent to the provider may still finish.`,
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      await setAiProviderEnabled(provider, enabled);
      setFeedback(`${name} is ${enabled ? 'enabled' : 'paused'} for new requests.`);
      onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update provider access.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <section className="settings-card ai-admin-card" aria-labelledby="admin-models">
        <div className="settings-title">
          <span className="settings-icon">
            <Cpu size={19} />
          </span>
          <div>
            <h2 id="admin-models">Model control</h2>
            <p>Choose which configured providers can accept new requests.</p>
          </div>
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
        <div className="admin-providers">
          {providers.map(({ id, name, note }) => {
            const configured =
              availability?.profiles.filter((profile) => profile.provider === id && profile.configured) ?? [];
            const on = overview.ai_providers[id];
            return (
              <div className="admin-provider" key={id}>
                <div className={`admin-provider-icon model-orb-${id}`} aria-hidden="true">
                  <Cpu size={17} />
                </div>
                <div className="admin-provider-copy">
                  <strong>
                    {name}{' '}
                    <span className={on ? 'provider-pill' : 'provider-pill paused'}>
                      {on ? 'Enabled' : 'Paused'}
                    </span>
                  </strong>
                  <p>{note}</p>
                  <small>
                    {availabilityError ||
                      (!availability
                        ? 'Checking server configuration…'
                        : configured.length
                          ? configured
                              .map(
                                (profile) =>
                                  `${aiProfiles.find((item) => item.id === profile.id)?.subtitle}: ${profile.model}${profile.source ? ` (${profile.source === 'vault' ? 'in-app slot' : 'environment'})` : ''}`,
                              )
                              .join(' · ')
                          : 'No server model configured')}
                  </small>
                </div>
                <button
                  className="button button-subtle"
                  type="button"
                  disabled={working}
                  onClick={() => void toggleProvider(id, name)}
                >
                  {on ? `Pause ${name}` : `Enable ${name}`}
                </button>
              </div>
            );
          })}
        </div>
        <p className="assistant-note">
          Configuration does not verify credentials, billing, or provider uptime. Saved provider keys cannot
          be displayed.
        </p>
      </section>
      <AiKeySlots accountId={sessionId} refreshVersion={refreshVersion} onRefresh={onRefresh} />
      <section className="settings-card ai-admin-card" aria-labelledby="admin-limits">
        <div className="settings-title">
          <span className="settings-icon">
            <SlidersHorizontal size={19} />
          </span>
          <div>
            <h2 id="admin-limits">Daily request limits</h2>
            <p>Shared across all enabled models and reset at midnight UTC.</p>
          </div>
        </div>
        <form className="admin-limits-form" onSubmit={(event) => void saveLimits(event)}>
          <label className="field">
            <span>Per account (1–10)</span>
            <input
              type="number"
              min="1"
              max="10"
              step="1"
              value={accountLimit}
              onChange={(event) => setAccountLimit(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Global (1–100)</span>
            <input
              type="number"
              min="1"
              max="100"
              step="1"
              value={globalLimit}
              onChange={(event) => setGlobalLimit(event.target.value)}
            />
          </label>
          <button
            className="button button-subtle"
            type="submit"
            disabled={working || !validLimits || !changedLimits}
          >
            Save limits
          </button>
        </form>
        <p className="assistant-note">
          Limits can be lowered within existing caps; the account limit cannot exceed the global limit. Claims
          already used today remain counted. These are not a billing cap.
        </p>
      </section>
      <section className="settings-card ai-admin-card" aria-labelledby="admin-usage">
        <div className="settings-title">
          <span className="settings-icon">
            <BarChart3 size={19} />
          </span>
          <div>
            <h2 id="admin-usage">AI usage · last 7 days</h2>
            <p>Daily request claims, in UTC.</p>
          </div>
        </div>
        <ul className="admin-usage-chart" aria-label="AI request claims by day">
          {overview.ai_usage_history.map((day) => (
            <li key={day.day}>
              <strong>{day.requests}</strong>
              <span className="admin-usage-track" aria-hidden="true">
                <span style={{ height: `${Math.max(4, (day.requests / maximum) * 100)}%` }} />
              </span>
              <time dateTime={day.day}>
                {new Date(`${day.day}T00:00:00Z`).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  timeZone: 'UTC',
                })}
              </time>
            </li>
          ))}
        </ul>
        <p className="assistant-note">
          Bar heights are relative to the busiest day shown. Claims include failed requests and direct quota
          claims; they are not successful responses or provider billing totals.
        </p>
      </section>
    </>
  );
}
