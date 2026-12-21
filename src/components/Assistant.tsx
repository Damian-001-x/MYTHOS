import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  Link2,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import {
  aiProfiles,
  getAssistantAvailability,
  requestAssistant,
  type AiAvailability,
  type AiProfileId,
} from '../lib/assistant';
import { displayType, type Entry, type Workspace } from '../lib/archive';

export function AssistantRequest({
  cloud,
  context,
  initialQuestion,
  availabilityVersion = 0,
}: {
  cloud: CloudArchive;
  context: string;
  initialQuestion: string;
  availabilityVersion?: number;
}) {
  const id = useId();
  const [question, setQuestion] = useState(initialQuestion);
  const [profile, setProfile] = useState<AiProfileId>('gemini-primary');
  const [availability, setAvailability] = useState<AiAvailability | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [answer, setAnswer] = useState('');
  const [answerModel, setAnswerModel] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const generation = useRef(0);
  const sessionId = cloud.session?.user.id;
  const chosen = aiProfiles.find((option) => option.id === profile)!;
  const chosenStatus = availability?.profiles.find((option) => option.id === profile);
  const canRequest = Boolean(availability?.ai_enabled && chosenStatus?.configured && chosenStatus.enabled);

  useEffect(() => {
    let active = true;
    setAvailability(null);
    setAvailabilityError('');
    if (!sessionId) {
      setAvailabilityLoading(false);
      return () => {
        active = false;
      };
    }
    setAvailabilityLoading(true);
    getAssistantAvailability(sessionId)
      .then((result) => {
        if (active) setAvailability(result);
      })
      .catch((reason: unknown) => {
        if (active)
          setAvailabilityError(
            reason instanceof Error ? reason.message : 'Could not check AI model availability.',
          );
      })
      .finally(() => {
        if (active) setAvailabilityLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId, availabilityRetry, availabilityVersion]);

  // Consent is specific to the current question, context, and provider. Ignore
  // late replies after a selected excerpt, provider, or account changes.
  useEffect(() => {
    generation.current += 1;
    setConsent(false);
    setAnswer('');
    setAnswerModel('');
    setRemaining(null);
    setFeedback('');
    setBusy(false);
    return () => {
      generation.current += 1;
    };
  }, [context, sessionId, profile]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consent || !question.trim() || !sessionId || busy || !canRequest) return;
    const started = ++generation.current;
    setBusy(true);
    setFeedback('');
    setAnswer('');
    try {
      const result = await requestAssistant(question, context, sessionId, profile);
      if (generation.current !== started) return;
      setAnswer(result.answer);
      setAnswerModel(result.model);
      setRemaining(result.remaining);
      setConsent(false);
    } catch (reason) {
      if (generation.current === started) {
        setFeedback(reason instanceof Error ? reason.message : 'The assistant could not respond.');
      }
    } finally {
      if (generation.current === started) setBusy(false);
    }
  }

  return (
    <form className="assistant-form" onSubmit={(event) => void submit(event)}>
      <fieldset className="model-picker">
        <legend>Choose your model</legend>
        <p className="model-picker-note">
          Gemini is the default. Choose another provider explicitly; requests never switch automatically.
        </p>
        <div className="model-grid">
          {aiProfiles.map((option) => {
            const status = availability?.profiles.find((item) => item.id === option.id);
            const disabled =
              busy ||
              !sessionId ||
              !availability ||
              !availability.ai_enabled ||
              !status?.configured ||
              !status.enabled;
            const statusText = !sessionId
              ? 'Sign in to check'
              : availabilityLoading
                ? 'Checking configuration…'
                : !availability
                  ? 'Status unavailable'
                  : !availability.ai_enabled
                    ? 'AI paused'
                    : !status?.enabled
                      ? 'Provider paused'
                      : !status?.configured
                        ? 'Not configured'
                        : `Configured · ${status.model}`;
            return (
              <label
                className={`model-choice ${profile === option.id ? 'selected' : ''} ${disabled ? 'unavailable' : ''}`}
                key={option.id}
              >
                <input
                  type="radio"
                  name={`${id}-model`}
                  value={option.id}
                  checked={profile === option.id}
                  disabled={disabled}
                  onChange={() => {
                    setConsent(false);
                    setProfile(option.id);
                  }}
                />
                <span className={`model-orb model-orb-${option.provider}`} aria-hidden="true">
                  <Sparkles size={17} />
                </span>
                <span className="model-choice-copy">
                  <strong>
                    {option.title} <em>{option.subtitle}</em>
                  </strong>
                  <small>{statusText}</small>
                </span>
                <span className="model-choice-indicator" aria-hidden="true" />
              </label>
            );
          })}
        </div>
        {availabilityError && (
          <p className="model-status-error" role="status">
            {availabilityError}{' '}
            <button type="button" onClick={() => setAvailabilityRetry((value) => value + 1)}>
              <RefreshCw size={13} /> Retry
            </button>
          </p>
        )}
        {availability && !availability.ai_enabled && (
          <p className="model-status-error" role="status">
            New AI requests are paused by the administrator.
          </p>
        )}
        {availability && availability.ai_enabled && !canRequest && (
          <p className="model-status-error" role="status">
            Choose a configured, enabled model to continue.
          </p>
        )}
        <p className="model-picker-note">Configuration is not a live provider health or billing check.</p>
      </fieldset>
      <label className="field" htmlFor={`${id}-question`}>
        <span>Your request</span>
        <textarea
          id={`${id}-question`}
          rows={4}
          maxLength={2000}
          value={question}
          disabled={busy}
          onChange={(event) => {
            setQuestion(event.target.value);
            setConsent(false);
          }}
          placeholder="What would you like help thinking through?"
          required
        />
      </label>
      <div className="assistant-preview" aria-label="Information to be sent">
        <strong>Context to be sent</strong>
        {context ? (
          <pre tabIndex={0} role="region" aria-label="Context text to be sent">
            {context}
          </pre>
        ) : (
          <p>No archive excerpt selected. Your request above will still be sent.</p>
        )}
      </div>
      <p className="assistant-disclosure">
        <LockKeyhole size={14} aria-hidden="true" />
        <span>
          Your request and the context shown above are sent to {chosen.company} through this server.{' '}
          {chosen.company}’s data and retention policies apply. Do not include anything you do not want to
          share. Suggestions can be wrong; they never change your archive automatically.
        </span>
      </p>
      <label className="assistant-consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={busy}
          onChange={(event) => setConsent(event.target.checked)}
        />
        <span>I agree to send this request and the displayed context to {chosen.company}.</span>
      </label>
      {!cloud.session && <p className="assistant-note">Sign in under Settings to use AI assistance.</p>}
      <div className="settings-actions">
        <button
          className="button button-gold progress-button"
          type="submit"
          aria-busy={busy}
          disabled={!cloud.session || !canRequest || !consent || busy || !question.trim()}
        >
          {busy ? (
            <>
              <LoaderCircle className="spin" size={16} /> Thinking…
            </>
          ) : (
            <>
              <Sparkles size={16} /> Ask the assistant
            </>
          )}
        </button>
        <span className="assistant-note">
          Up to {availability?.account_limit ?? 10} requests per confirmed account per UTC day. Provider
          failures consume a request.
        </span>
      </div>
      {feedback && (
        <p className="assistant-error" role="alert">
          {feedback}
        </p>
      )}
      {answer && (
        <section className="assistant-answer" aria-live="polite" aria-label="Assistant suggestion">
          <div>
            <Sparkles size={16} />
            <strong>For your consideration</strong>
          </div>
          <p>{answer}</p>
          <small>
            Model: {answerModel}
            {remaining !== null ? ` · ${remaining} personal requests remaining today.` : ''}
          </small>
        </section>
      )}
    </form>
  );
}

function excerpt(entry: Entry | undefined): string {
  if (!entry) return '';
  const body = entry.body.slice(0, 5000);
  return [
    `Title: ${entry.title}`,
    `Type: ${displayType(entry)}`,
    `Status: ${entry.status}`,
    `Summary: ${entry.summary || '(none)'}`,
    `Notes${entry.body.length > body.length ? ' (first 5,000 characters)' : ''}:\n${body || '(none)'}`,
  ].join('\n');
}

export function AssistantPage({
  workspace,
  cloud,
  onOpen,
}: {
  workspace: Workspace;
  cloud: CloudArchive;
  onOpen: (id: string) => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  const active = useMemo(() => workspace.entries.filter((entry) => !entry.archivedAt), [workspace.entries]);
  const selected = active.find((entry) => entry.id === selectedId);
  const connected = useMemo(() => {
    const activeIds = new Set(active.map((entry) => entry.id));
    const ids = new Set<string>();
    for (const link of workspace.relationships) {
      if (activeIds.has(link.sourceId) && activeIds.has(link.targetId)) {
        ids.add(link.sourceId);
        ids.add(link.targetId);
      }
    }
    return ids;
  }, [active, workspace.relationships]);
  const noSummary = active.filter((entry) => !entry.summary.trim());
  const noConnections = active.filter((entry) => !connected.has(entry.id));
  const unfinished = active.filter((entry) => entry.status === 'Draft' || entry.status === 'Provisional');
  const checks = [
    {
      label: 'Without a summary',
      entries: noSummary,
      icon: BookOpen,
      detail: 'A short description can make an entry easier to rediscover.',
    },
    {
      label: 'Without connections',
      entries: noConnections,
      icon: Link2,
      detail: 'Consider whether this entry relates to another active story.',
    },
    {
      label: 'Draft or provisional',
      entries: unfinished,
      icon: WandSparkles,
      detail: 'These entries are still marked as works in progress.',
    },
  ];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> A LITTLE CREATIVE COMPANY
          </p>
          <h1>Archivist’s assistant</h1>
          <p className="page-subtitle">Find a thread to follow. Your judgment remains the final word.</p>
        </div>
      </div>
      <div className="assistant-hero">
        <div className="assistant-hero-orbit" aria-hidden="true">
          <Sparkles size={31} />
        </div>
        <div>
          <p className="eyebrow">✦ A PARTNER FOR THE POSSIBLE</p>
          <h2>
            Every world begins with <em>what if.</em>
          </h2>
          <p>Explore new ideas with your choice of model, on your terms.</p>
        </div>
        <span className="assistant-hero-label">GEMINI FIRST · YOUR CHOICE ALWAYS</span>
      </div>
      <div className="assistant-layout">
        <section className="settings-card assistant-main" aria-labelledby="assistant-heading">
          <div className="settings-title">
            <span className="settings-icon">
              <Sparkles size={19} />
            </span>
            <div>
              <h2 id="assistant-heading">Think it through together</h2>
              <p>Brainstorm, summarize, or ask for a consistency review.</p>
            </div>
          </div>
          <p className="settings-description">
            Select a configured model and review exactly what will be sent. A confirmed account is required.
          </p>
          <label className="field assistant-select">
            <span>Optional entry excerpt</span>
            <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
              <option value="">No archive excerpt</option>
              {active.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title} · {displayType(entry)}
                </option>
              ))}
            </select>
          </label>
          <AssistantRequest
            key={cloud.session?.user.id || 'signed-out'}
            cloud={cloud}
            context={excerpt(selected)}
            initialQuestion="Help me brainstorm a few possibilities for this world."
          />
        </section>
        <aside className="assistant-side" aria-label="Local archive checks">
          <div className="assistant-side-heading">
            <ShieldCheck size={17} />
            <div>
              <h2>Local archive checks</h2>
              <p>Simple rules, not AI. These stay in this browser.</p>
            </div>
          </div>
          {checks.map(({ label, entries, icon: Icon, detail }) => (
            <section key={label} className="assistant-check">
              <div>
                <Icon size={16} />
                <strong>{entries.length}</strong>
                <span>{label}</span>
              </div>
              <p>{detail}</p>
              {entries.slice(0, 2).map((entry) => (
                <button type="button" key={entry.id} onClick={() => onOpen(entry.id)}>
                  {entry.title}
                  <ArrowRight size={13} />
                </button>
              ))}
            </section>
          ))}
          <p className="assistant-note">These are optional prompts, not errors or changes to canon.</p>
        </aside>
      </div>
    </>
  );
}
