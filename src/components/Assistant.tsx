import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, BookOpen, Link2, LoaderCircle, ShieldCheck, Sparkles, WandSparkles } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import { requestAssistant } from '../lib/assistant';
import { displayType, type Entry, type Workspace } from '../lib/archive';

export function AssistantRequest({
  cloud,
  context,
  initialQuestion,
}: {
  cloud: CloudArchive;
  context: string;
  initialQuestion: string;
}) {
  const id = useId();
  const [question, setQuestion] = useState(initialQuestion);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [answer, setAnswer] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const generation = useRef(0);
  const sessionId = cloud.session?.user.id;

  // Consent is specific to the current question and context, not a persistent
  // permission to send the archive on later requests. Ignore late replies after
  // either the selected excerpt or the signed-in account changes.
  useEffect(() => {
    generation.current += 1;
    setConsent(false);
    setAnswer('');
    setRemaining(null);
    setFeedback('');
    setBusy(false);
    return () => {
      generation.current += 1;
    };
  }, [context, sessionId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consent || !question.trim() || !sessionId || busy) return;
    const started = ++generation.current;
    setBusy(true);
    setFeedback('');
    setAnswer('');
    try {
      const result = await requestAssistant(question, context, sessionId);
      if (generation.current !== started) return;
      setAnswer(result.answer);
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
          <pre>{context}</pre>
        ) : (
          <p>No archive excerpt selected. Your request above will still be sent.</p>
        )}
      </div>
      <p className="assistant-disclosure">
        Your request and the context shown above are sent to OpenAI through this server. OpenAI’s data and
        retention policies apply. Do not include anything you do not want to share. Suggestions can be wrong;
        they never change your archive automatically.
      </p>
      <label className="assistant-consent">
        <input
          type="checkbox"
          checked={consent}
          disabled={busy}
          onChange={(event) => setConsent(event.target.checked)}
        />
        <span>I agree to send this request and the displayed context to OpenAI.</span>
      </label>
      {!cloud.session && <p className="assistant-note">Sign in under Settings to use AI assistance.</p>}
      <div className="settings-actions">
        <button
          className="button button-gold progress-button"
          type="submit"
          aria-busy={busy}
          disabled={!cloud.session || !consent || busy || !question.trim()}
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
        <span className="assistant-note">Up to 10 requests per confirmed account per UTC day.</span>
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
          {remaining !== null && <small>{remaining} personal requests remaining today.</small>}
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
            AI requires a server-side OpenAI configuration and a confirmed account. Availability is checked
            when you send a request.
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
