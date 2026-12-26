import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  Copy,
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
  AssistantModelChanged,
  assistantRequestFits,
  getAssistantAvailability,
  requestAssistant,
  type AiAvailability,
  type AiProfileId,
} from '../lib/assistant';
import { displayType, type Workspace } from '../lib/archive';
import {
  assistantConsistencyExcerpt,
  assistantEntryExcerpt,
  type AssistantPrompt,
} from '../lib/assistant-context';
import { assistantInstruction } from '../lib/assistant-instruction';

export type AssistantActivity = { busy: boolean; hasQuestion: boolean; hasAnswer: boolean };

export function AssistantRequest({
  cloud,
  context,
  initialQuestion,
  availabilityVersion = 0,
  prompts = [],
  onActivityChange,
  signInMessage = 'Sign in under Settings to use AI assistance.',
}: {
  cloud: Pick<CloudArchive, 'session'>;
  context: string;
  initialQuestion: string;
  availabilityVersion?: number;
  prompts?: AssistantPrompt[];
  onActivityChange?: (activity: AssistantActivity) => void;
  signInMessage?: string;
}) {
  const id = useId();
  const [question, setQuestion] = useState(initialQuestion);
  const [profile, setProfile] = useState<AiProfileId>('gemini-primary');
  const [availability, setAvailability] = useState<AiAvailability | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [consentFor, setConsentFor] = useState<{
    question: string;
    context: string;
    profile: AiProfileId;
    sessionId: string | undefined;
    model: string | null | undefined;
    availabilityVersion: number;
    availabilityRetry: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [answer, setAnswer] = useState('');
  const [answerModel, setAnswerModel] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const generation = useRef(0);
  const sending = useRef<number | null>(null);
  const sessionId = cloud.session?.user.id;
  const currentRequest = useRef({ context, sessionId, profile });
  currentRequest.current = { context, sessionId, profile };
  const chosen = aiProfiles.find((option) => option.id === profile)!;
  const chosenStatus = availability?.profiles.find((option) => option.id === profile);
  const canRequest = Boolean(
    availability?.ai_enabled && chosenStatus?.configured && chosenStatus.enabled && chosenStatus.model,
  );
  const fitsRequest = assistantRequestFits(question, context, profile, chosenStatus?.model ?? '');
  // Derive consent from the exact request rather than relying on an effect to
  // clear a checkbox after the question, excerpt, provider, or account changes.
  const consent = Boolean(
    consentFor &&
    consentFor.question === question &&
    consentFor.context === context &&
    consentFor.profile === profile &&
    consentFor.sessionId === sessionId &&
    consentFor.model === chosenStatus?.model &&
    consentFor.availabilityVersion === availabilityVersion &&
    consentFor.availabilityRetry === availabilityRetry,
  );

  useEffect(() => {
    let active = true;
    setConsentFor(null);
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

  // Ignore late replies after a selected excerpt, provider, account, or dialog changes.
  useEffect(() => {
    generation.current += 1;
    sending.current = null;
    setConsentFor(null);
    setAnswer('');
    setAnswerModel('');
    setRemaining(null);
    setFeedback('');
    setCopyMessage('');
    setBusy(false);
    return () => {
      generation.current += 1;
    };
  }, [context, sessionId, profile]);

  useEffect(() => {
    onActivityChange?.({ busy, hasQuestion: question !== initialQuestion, hasAnswer: !!answer });
  }, [busy, question, initialQuestion, answer, onActivityChange]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !consent ||
      !question.trim() ||
      !sessionId ||
      !chosenStatus?.model ||
      busy ||
      sending.current !== null ||
      !canRequest ||
      !fitsRequest
    )
      return;
    const started = ++generation.current;
    sending.current = started;
    const isCurrent = () =>
      generation.current === started &&
      currentRequest.current.context === context &&
      currentRequest.current.sessionId === sessionId &&
      currentRequest.current.profile === profile;
    // Consent applies to one attempt, even when a provider or network request fails.
    setConsentFor(null);
    setBusy(true);
    setFeedback('');
    setAnswer('');
    setCopyMessage('');
    try {
      const result = await requestAssistant(question, context, sessionId, profile, chosenStatus.model);
      if (!isCurrent()) return;
      setAnswer(result.answer);
      setAnswerModel(result.model);
      setRemaining(result.remaining);
    } catch (reason) {
      if (isCurrent()) {
        setFeedback(reason instanceof Error ? reason.message : 'The assistant could not respond.');
        // Reload metadata only, never the prompt. A new model requires a new
        // review and consent before the user can submit again.
        if (reason instanceof AssistantModelChanged) setAvailabilityRetry((value) => value + 1);
      }
    } finally {
      if (sending.current === started) sending.current = null;
      if (isCurrent()) setBusy(false);
    }
  }

  function updateQuestion(value: string) {
    setQuestion(value);
    setConsentFor(null);
    setAnswer('');
    setAnswerModel('');
    setRemaining(null);
    setFeedback('');
    setCopyMessage('');
  }

  async function copyAnswer() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(answer);
      setCopyMessage('Suggestion copied.');
    } catch {
      setCopyMessage('Could not copy automatically. Select the suggestion text to copy it.');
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
                    setConsentFor(null);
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
      {prompts.length > 0 && (
        <div className="assistant-starters" role="group" aria-label="Suggested questions">
          <span>Start with a question</span>
          <div>
            {prompts.map((prompt) => (
              <button
                key={prompt.label}
                type="button"
                className="button button-subtle"
                disabled={busy}
                onClick={() => updateQuestion(prompt.question)}
              >
                {prompt.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <label className="field" htmlFor={`${id}-question`}>
        <span>Your request</span>
        <textarea
          id={`${id}-question`}
          rows={4}
          maxLength={2000}
          value={question}
          disabled={busy}
          onChange={(event) => updateQuestion(event.target.value)}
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
      <div className="assistant-preview" role="region" aria-label="Fixed instruction to be sent">
        <strong>Fixed instruction also sent to the model</strong>
        <p>{assistantInstruction}</p>
      </div>
      <p className="assistant-disclosure">
        <LockKeyhole size={14} aria-hidden="true" />
        <span>
          Your request and the context shown above are sent to {chosen.company} through this server, along
          with a fixed instruction to provide reviewable suggestions. {chosen.company}’s data and retention
          policies apply. Never include passwords, API keys, access tokens, or anything else you do not want
          to share. Suggestions can be wrong; they never change your archive automatically.
        </span>
      </p>
      <label className="assistant-consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={busy || !canRequest}
          onChange={(event) =>
            setConsentFor(
              event.target.checked
                ? {
                    question,
                    context,
                    profile,
                    sessionId,
                    model: chosenStatus?.model,
                    availabilityVersion,
                    availabilityRetry,
                  }
                : null,
            )
          }
        />
        <span>I agree to send this request and the displayed context to {chosen.company}.</span>
      </label>
      {!cloud.session && <p className="assistant-note">{signInMessage}</p>}
      {chosenStatus?.model && !fitsRequest && (
        <p className="assistant-error" role="alert">
          This request is too large. Shorten your question or remove the selected context.
        </p>
      )}
      <div className="settings-actions">
        <button
          className="button button-gold progress-button"
          type="submit"
          aria-busy={busy}
          disabled={!cloud.session || !canRequest || !consent || busy || !question.trim() || !fitsRequest}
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
          <div className="assistant-answer-actions">
            <button type="button" className="button button-subtle" onClick={() => void copyAnswer()}>
              <Copy size={14} aria-hidden="true" /> Copy suggestion
            </button>
            {copyMessage && <span role="status">{copyMessage}</span>}
          </div>
        </section>
      )}
    </form>
  );
}

function ConsistencyReview({ workspace, cloud }: { workspace: Workspace; cloud: CloudArchive }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [activity, setActivity] = useState<AssistantActivity>({
    busy: false,
    hasQuestion: false,
    hasAnswer: false,
  });
  const active = workspace.entries.filter((entry) => !entry.archivedAt);
  const selected = active.filter((entry) => ids.includes(entry.id));
  const visible = active
    .filter((entry) =>
      `${entry.title} ${displayType(entry)}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    )
    .slice(0, 50);
  const context =
    selected.length >= 2 ? assistantConsistencyExcerpt(selected, workspace.relationships, includeNotes) : '';

  useEffect(() => {
    const activeIds = new Set(
      workspace.entries.filter((entry) => !entry.archivedAt).map((entry) => entry.id),
    );
    setIds((current) => {
      const next = current.filter((id) => activeIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [workspace.entries]);

  function close() {
    if (
      activity.busy &&
      !window.confirm(
        'A request is in progress. Closing hides its response but cannot recall content already sent. Close anyway?',
      )
    )
      return;
    if (
      !activity.busy &&
      (activity.hasQuestion || activity.hasAnswer) &&
      !window.confirm(
        'Close the comparison and discard its question and response? Your archive will not change.',
      )
    )
      return;
    setOpen(false);
    setIds([]);
    setQuery('');
    setIncludeNotes(false);
    setActivity({ busy: false, hasQuestion: false, hasAnswer: false });
  }

  return (
    <section className="settings-card consistency-review" aria-labelledby="consistency-review-heading">
      <h2 id="consistency-review-heading">Compare selected entries</h2>
      <p className="settings-description">
        Review two to four entries together for possible inconsistencies or open questions. The model only
        sees the excerpts you select and may be wrong; suggestions never change your archive.
      </p>
      {!open ? (
        <button
          type="button"
          className="button button-subtle"
          disabled={cloud.busy}
          onClick={() => setOpen(true)}
        >
          <Sparkles size={15} /> Set up comparison
        </button>
      ) : (
        <>
          <label className="field share-search">
            <span>Find entries to compare</span>
            <input
              maxLength={120}
              value={query}
              disabled={activity.busy}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search names or types"
            />
          </label>
          <div className="share-picker" role="group" aria-label="Select entries to compare">
            {visible.map((entry) => (
              <label key={entry.id} className="share-option">
                <input
                  type="checkbox"
                  checked={ids.includes(entry.id)}
                  disabled={activity.busy || (!ids.includes(entry.id) && selected.length >= 4)}
                  onChange={(event) =>
                    setIds((current) =>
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
          {active.length > 50 && (
            <p className="cloud-note">Showing up to 50 matches. Search to find other entries.</p>
          )}
          <p className="cloud-note">{selected.length} of 4 entries selected. Choose at least 2.</p>
          <label className="share-check">
            <input
              type="checkbox"
              checked={includeNotes}
              disabled={activity.busy}
              onChange={(event) => setIncludeNotes(event.target.checked)}
            />
            Include up to the first 600 characters of each selected entry’s notes
          </label>
          <p className="assistant-note">
            The preview includes selected titles, types, status, up to 300 characters of each summary, and up
            to eight connections between selected entries. Notes are off by default. Even selected text can
            mention other private information. Images, structured details, aliases and other entries are not
            collected.
          </p>
          {selected.length >= 2 && (
            <AssistantRequest
              cloud={cloud}
              context={context}
              initialQuestion="Compare these selected excerpts for possible inconsistencies. Cite the entry numbers, distinguish uncertainty from established facts, and do not infer unseen material."
              prompts={[
                {
                  label: 'Compare consistency',
                  question:
                    'Compare these selected excerpts for possible inconsistencies. Cite entry numbers and distinguish uncertainty from established facts.',
                },
                {
                  label: 'Find open questions',
                  question:
                    'Identify useful open questions raised by the selected excerpts. Do not invent established facts.',
                },
                {
                  label: 'Review connections',
                  question:
                    'Review only the connections shown between the selected entries. What questions or possible tensions merit human review?',
                },
              ]}
              onActivityChange={setActivity}
            />
          )}
          <button type="button" className="text-button consistency-close" onClick={close}>
            Close comparison
          </button>
        </>
      )}
    </section>
  );
}

export function AssistantPage({
  workspace,
  cloud,
  onOpen,
  onOpenEntryStudio,
}: {
  workspace: Workspace;
  cloud: CloudArchive;
  onOpen: (id: string) => void;
  onOpenEntryStudio: () => void;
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
      <section className="ai-studio-launch" aria-labelledby="entry-studio-heading">
        <div>
          <p className="eyebrow">✦ FROM IDEA TO ARCHIVE</p>
          <h2 id="entry-studio-heading">Give your world more stories</h2>
          <p>Create entries in any category or complete saved entries, with review and automatic options.</p>
        </div>
        <button
          type="button"
          className="button button-gold"
          onClick={onOpenEntryStudio}
          disabled={cloud.busy}
        >
          <Sparkles size={16} /> Create &amp; complete entries
        </button>
      </section>
      <ConsistencyReview workspace={workspace} cloud={cloud} />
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
            context={selected ? assistantEntryExcerpt(selected) : ''}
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
