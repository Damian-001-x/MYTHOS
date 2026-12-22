import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, LockKeyhole, RefreshCw, Sparkles } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import {
  AI_ENTRY_BATCH_LIMIT,
  AI_NEW_ENTRY_LIMIT,
  completeEntryQuestion,
  completionChanges,
  completionContext,
  createEntriesQuestion,
  parseAiEntryResponse,
  proposedNewEntry,
  type AiCreateType,
  type AiEntryApplication,
  type AiEntryApplyResult,
  type AiEntryChange,
  type AiEntryProposal,
  type AiSaveMode,
} from '../lib/ai-entries';
import {
  displayType,
  entryTypes,
  snapshotEntry,
  type Entry,
  type EntrySnapshot,
  type Workspace,
} from '../lib/archive';
import {
  aiProfiles,
  AssistantModelChanged,
  assistantRequestFits,
  getAssistantAvailability,
  requestAssistant,
  type AiAvailability,
  type AiProfileId,
} from '../lib/assistant';
import { assistantInstruction } from '../lib/assistant-instruction';
import { Modal } from './Modal';

type CompletionRow = {
  entry: Entry;
  proposal: AiEntryProposal;
  changes: AiEntryChange[];
  selected: string[];
};
type PendingResults =
  | { kind: 'create'; base: Workspace; entries: EntrySnapshot[]; selected: boolean[] }
  | { kind: 'complete'; base: Workspace; rows: CompletionRow[]; processed: string[] };

type StudioRequest = { question: string; context: string; entry?: Entry };

type Apply = (base: Workspace, scope: string, application: AiEntryApplication) => AiEntryApplyResult;

function resultMessage(result: Extract<AiEntryApplyResult, { ok: true }>): string {
  const parts: string[] = [];
  if (result.added)
    parts.push(`${result.added} new ${result.added === 1 ? 'entry' : 'entries'} added as Draft`);
  if (result.completed)
    parts.push(
      `${result.changes} ${result.changes === 1 ? 'change' : 'changes'} added to ${result.completed} ${result.completed === 1 ? 'entry' : 'entries'}`,
    );
  if (result.skipped)
    parts.push(
      `${result.skipped} ${result.skipped === 1 ? 'entry was' : 'entries were'} skipped because the title already exists`,
    );
  return parts.length ? `${parts.join('. ')}.` : 'No eligible changes were found; the archive is unchanged.';
}

function previewNewEntry(entry: EntrySnapshot): string {
  return JSON.stringify(
    {
      title: entry.title,
      type: entry.type,
      ...(entry.type === 'Custom' ? { customType: entry.customType } : {}),
      summary: entry.summary,
      body: entry.body,
      aliases: entry.aliases,
      tags: entry.tags,
      details: entry.fields,
      ...(entry.type === 'Event'
        ? {
            date: entry.eventDate,
            endDate: entry.eventEndDate,
            datePrecision: entry.datePrecision,
            calendar: entry.eventCalendar,
            era: entry.eventEra,
            order: entry.eventOrder,
          }
        : {}),
    },
    null,
    2,
  );
}

/**
 * The model can only return text. This client validates it and is the only
 * place where a user-authorized, additive archive change can be requested.
 */
export function AiEntryStudio({
  workspace,
  scope,
  cloud,
  initialEntryId,
  canSave,
  onApply,
  onClose,
}: {
  workspace: Workspace;
  scope: string;
  cloud: Pick<CloudArchive, 'session'>;
  initialEntryId?: string;
  canSave: boolean;
  onApply: Apply;
  onClose: () => void;
}) {
  const id = useId();
  const [action, setAction] = useState<'create' | 'complete'>(initialEntryId ? 'complete' : 'create');
  const [saveMode, setSaveMode] = useState<AiSaveMode>('review');
  const [brief, setBrief] = useState('');
  const [createType, setCreateType] = useState<AiCreateType>('Mixed');
  const [customType, setCustomType] = useState('');
  const [count, setCount] = useState(1);
  const [entryQuery, setEntryQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>(initialEntryId ? [initialEntryId] : []);
  const [profile, setProfile] = useState<AiProfileId>('gemini-primary');
  const [availability, setAvailability] = useState<AiAvailability | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [consentFor, setConsentFor] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState('');
  const [feedback, setFeedback] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<PendingResults | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const generation = useRef(0);
  const running = useRef(false);
  const stopRequested = useRef(false);
  const sessionId = cloud.session?.user.id;
  const active = useMemo(() => workspace.entries.filter((entry) => !entry.archivedAt), [workspace.entries]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedEntries = active.filter((entry) => selectedSet.has(entry.id));
  const query = entryQuery.trim().toLocaleLowerCase();
  const visible = query
    ? active.filter((entry) => `${entry.title} ${displayType(entry)}`.toLocaleLowerCase().includes(query))
    : active;
  // Keep large archives usable without rendering thousands of checkboxes.
  const visibleEntries = visible.slice(0, 200);
  const accountLimit = availability?.account_limit ?? AI_ENTRY_BATCH_LIMIT;
  const batch = selectedEntries.slice(0, Math.min(accountLimit, AI_ENTRY_BATCH_LIMIT));
  const chosen = aiProfiles.find((option) => option.id === profile)!;
  const chosenStatus = availability?.profiles.find((option) => option.id === profile);
  const canRequest = Boolean(
    availability?.ai_enabled && chosenStatus?.configured && chosenStatus.enabled && chosenStatus.model,
  );
  const plan: StudioRequest[] =
    action === 'create'
      ? [{ question: createEntriesQuestion(brief, count, createType, customType), context: '' }]
      : batch.map((entry) => ({
          question: completeEntryQuestion(brief),
          context: completionContext(entry),
          entry,
        }));
  const requestFits = Boolean(
    chosenStatus?.model &&
    plan.every((request) =>
      assistantRequestFits(request.question, request.context, profile, chosenStatus.model!),
    ),
  );
  // Consent is derived from every exact request, provider/model, account, save
  // mode and selection. It cannot silently survive any relevant change.
  const consentKey = JSON.stringify({
    profile,
    model: chosenStatus?.model,
    sessionId,
    scope,
    action,
    saveMode,
    availabilityRetry,
    selected: selectedEntries.map((entry) => entry.id),
    requests: plan.map((request) => ({
      question: request.question,
      context: request.context,
      id: request.entry?.id,
      updatedAt: request.entry?.updatedAt,
    })),
  });
  const consent = !!consentFor && consentFor === consentKey;
  const current = useRef({ scope, sessionId, workspace });
  current.current = { scope, sessionId, workspace };
  const controlsDisabled = busy || !!pending;
  // Do not resurrect an earlier checkbox if a user changes a request and then
  // changes it back; every newly reviewed plan needs a fresh opt-in.
  useEffect(() => {
    setConsentFor('');
  }, [consentKey]);
  const ready = Boolean(
    sessionId &&
    canRequest &&
    canSave &&
    requestFits &&
    (action === 'create' ? brief.trim() && count >= 1 && count <= AI_NEW_ENTRY_LIMIT : batch.length),
  );

  useEffect(() => {
    let activeRequest = true;
    setAvailability(null);
    setAvailabilityError('');
    setConsentFor('');
    if (!sessionId) {
      setAvailabilityLoading(false);
      return () => {
        activeRequest = false;
      };
    }
    setAvailabilityLoading(true);
    getAssistantAvailability(sessionId)
      .then((value) => {
        if (activeRequest) setAvailability(value);
      })
      .catch((error: unknown) => {
        if (activeRequest)
          setAvailabilityError(error instanceof Error ? error.message : 'Could not check AI models.');
      })
      .finally(() => {
        if (activeRequest) setAvailabilityLoading(false);
      });
    return () => {
      activeRequest = false;
    };
  }, [sessionId, availabilityRetry]);

  useEffect(
    () => () => {
      generation.current += 1;
      stopRequested.current = true;
    },
    [],
  );

  function close() {
    if (
      busy &&
      !window.confirm(
        'A request is in progress. Closing cannot recall content already sent, but its unfinished results will not be applied. Close?',
      )
    )
      return;
    if (
      !busy &&
      pending &&
      !window.confirm('Discard these unsaved AI suggestions? Your archive will not be changed.')
    )
      return;
    if (!busy && !pending && brief.trim() && !window.confirm('Close entry studio and discard your brief?'))
      return;
    generation.current += 1;
    stopRequested.current = true;
    onClose();
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !consent || !sessionId || !chosenStatus?.model || busy || running.current) return;
    const base = workspace;
    const started = ++generation.current;
    const model = chosenStatus.model;
    const selectedMode = saveMode;
    const selectedAction = action;
    const selectedPlan = plan;
    const selectedCount = count;
    const selectedType = createType;
    const selectedCustomType = customType;
    const alive = () =>
      generation.current === started &&
      current.current.scope === scope &&
      current.current.sessionId === sessionId;
    const stable = () => alive() && current.current.workspace === base;
    running.current = true;
    stopRequested.current = false;
    setStopping(false);
    setConsentFor('');
    setFeedback('');
    setNotice('');
    setRemaining(null);
    setBusy(true);
    const rows: CompletionRow[] = [];
    let created: EntrySnapshot[] = [];
    let requestsCompleted = 0;
    let failure = '';
    let lastRemaining: number | null = null;
    try {
      for (let index = 0; index < selectedPlan.length; index += 1) {
        if (!stable() || stopRequested.current) break;
        const request = selectedPlan[index];
        setProgress(
          `Request ${index + 1} of ${selectedPlan.length}${request.entry ? ` · ${request.entry.title}` : ''}`,
        );
        try {
          const reply = await requestAssistant(request.question, request.context, sessionId, profile, model);
          if (!stable()) break;
          lastRemaining = reply.remaining;
          setRemaining(reply.remaining);
          const proposals = parseAiEntryResponse(
            reply.answer,
            selectedAction === 'create' ? selectedCount : 1,
          );
          if (selectedAction === 'create') {
            created = proposals.map((proposal) =>
              proposedNewEntry(proposal, selectedType, selectedCustomType),
            );
          } else if (request.entry) {
            const changes = completionChanges(request.entry, proposals[0], 'review');
            rows.push({
              entry: request.entry,
              proposal: proposals[0],
              changes,
              selected: changes.filter((change) => change.defaultSelected).map((change) => change.id),
            });
          }
          requestsCompleted += 1;
          if (reply.remaining === 0) break;
        } catch (error) {
          if (!alive()) break;
          failure = error instanceof Error ? error.message : 'The AI could not generate entry suggestions.';
          if (error instanceof AssistantModelChanged) setAvailabilityRetry((value) => value + 1);
          break;
        }
      }
      if (!alive()) return;
      if (!stable()) {
        setFeedback('The archive changed while AI was working. Its results were discarded; start again.');
        return;
      }
      const produced = selectedAction === 'create' ? created.length > 0 : rows.length > 0;
      if (!produced) {
        setFeedback(
          failure ||
            (stopRequested.current
              ? 'Stopped before a result was ready. Nothing was changed.'
              : 'No entry suggestions were returned.'),
        );
        return;
      }
      let saveFailure = '';
      const review: PendingResults =
        selectedAction === 'create'
          ? { kind: 'create', base, entries: created, selected: created.map(() => true) }
          : { kind: 'complete', base, rows, processed: rows.map((row) => row.entry.id) };
      if (selectedMode === 'review') {
        setPending(review);
        setNotice(
          `${requestsCompleted} ${requestsCompleted === 1 ? 'request is' : 'requests are'} ready to review. Nothing has been saved yet.${lastRemaining === 0 ? ' Your daily allowance is exhausted.' : ''}`,
        );
      } else {
        const application: AiEntryApplication =
          review.kind === 'create'
            ? { kind: 'create', entries: review.entries }
            : {
                kind: 'complete',
                mode: 'automatic',
                entries: review.rows.map((row) => ({
                  id: row.entry.id,
                  updatedAt: row.entry.updatedAt,
                  expected: snapshotEntry(row.entry),
                  proposal: row.proposal,
                  selected: completionChanges(row.entry, row.proposal, 'automatic').map(
                    (change) => change.id,
                  ),
                })),
              };
        const result = onApply(base, scope, application);
        if (result.ok) {
          if (review.kind === 'complete') {
            const processed = new Set(review.processed);
            setSelectedIds((currentIds) => currentIds.filter((entryId) => !processed.has(entryId)));
          }
          setNotice(
            `${resultMessage(result)}${lastRemaining === 0 ? ' Your daily allowance is exhausted.' : ''}`,
          );
        } else {
          setPending(review);
          saveFailure = `${result.message} Your generated suggestions are available below for review.`;
        }
      }
      if (saveFailure || failure) setFeedback([saveFailure, failure].filter(Boolean).join(' '));
      else if (stopRequested.current)
        setFeedback('Stopped after the current request. Unprocessed entries remain selected.');
    } finally {
      running.current = false;
      if (alive()) {
        setBusy(false);
        setStopping(false);
        setProgress('');
      }
    }
  }

  function applyReview() {
    if (!pending) return;
    const application: AiEntryApplication =
      pending.kind === 'create'
        ? { kind: 'create', entries: pending.entries.filter((_, index) => pending.selected[index]) }
        : {
            kind: 'complete',
            mode: 'review',
            entries: pending.rows.map((row) => ({
              id: row.entry.id,
              updatedAt: row.entry.updatedAt,
              expected: snapshotEntry(row.entry),
              proposal: row.proposal,
              selected: row.selected,
            })),
          };
    const result = onApply(pending.base, scope, application);
    if (!result.ok) {
      setFeedback(result.message);
      return;
    }
    if (pending.kind === 'complete') {
      const processed = new Set(pending.processed);
      setSelectedIds((currentIds) => currentIds.filter((entryId) => !processed.has(entryId)));
    }
    setPending(null);
    setFeedback('');
    setNotice(`${resultMessage(result)} Unselected suggestions were discarded.`);
  }

  function discardReview() {
    if (!pending || !window.confirm('Discard these unsaved AI suggestions?')) return;
    if (pending.kind === 'complete') {
      const processed = new Set(pending.processed);
      setSelectedIds((currentIds) => currentIds.filter((entryId) => !processed.has(entryId)));
    }
    setPending(null);
    setFeedback('');
    setNotice('Suggestions discarded. Unprocessed entries remain selected.');
  }

  const hasReviewSelection =
    pending?.kind === 'create'
      ? pending.selected.some(Boolean)
      : pending?.kind === 'complete'
        ? pending.rows.some((row) => row.selected.length > 0)
        : false;

  return (
    <Modal title="Create & complete entries" eyebrow="AI ENTRY STUDIO" onClose={close} wide hideAssistant>
      <div className="ai-entry-studio">
        <p className="ai-studio-intro">
          Turn a brief into new entries or add ideas to saved entries of any type. You choose whether to
          review suggestions or automatically fill blanks. Existing text is never replaced.
        </p>
        <form onSubmit={(event) => void generate(event)} className="ai-studio-form">
          <fieldset className="ai-studio-controls">
            <legend>What would you like to do?</legend>
            <div className="ai-studio-choice-row">
              <label>
                <input
                  type="radio"
                  name={`${id}-action`}
                  disabled={controlsDisabled}
                  checked={action === 'create'}
                  onChange={() => setAction('create')}
                />{' '}
                Create new entries
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-action`}
                  disabled={controlsDisabled}
                  checked={action === 'complete'}
                  onChange={() => setAction('complete')}
                />{' '}
                Complete saved entries
              </label>
            </div>
            {action === 'create' ? (
              <div className="ai-studio-grid">
                <label className="field">
                  <span>Entry type</span>
                  <select
                    disabled={controlsDisabled}
                    value={createType}
                    onChange={(event) => setCreateType(event.target.value as AiCreateType)}
                  >
                    <option value="Mixed">Any / mixed types</option>
                    {entryTypes.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Number of entries</span>
                  <select
                    disabled={controlsDisabled}
                    value={count}
                    onChange={(event) => setCount(Number(event.target.value))}
                  >
                    {Array.from({ length: AI_NEW_ENTRY_LIMIT }, (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {index + 1}
                      </option>
                    ))}
                  </select>
                </label>
                {createType === 'Custom' && (
                  <label className="field field-wide">
                    <span>
                      Custom type name <small>optional</small>
                    </span>
                    <input
                      disabled={controlsDisabled}
                      maxLength={60}
                      value={customType}
                      onChange={(event) => setCustomType(event.target.value)}
                      placeholder="e.g. Deity or vehicle"
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="ai-studio-targets">
                <div className="ai-studio-target-header">
                  <strong>Choose active entries</strong>
                  <span>{selectedEntries.length} selected</span>
                </div>
                <p className="assistant-note">
                  One AI request per entry. Archived entries are excluded; unsaved editor drafts are not read.
                </p>
                <label className="field">
                  <span>Find entries</span>
                  <input
                    disabled={controlsDisabled}
                    value={entryQuery}
                    onChange={(event) => setEntryQuery(event.target.value)}
                    placeholder="Search names or types"
                  />
                </label>
                <div className="ai-studio-list-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setSelectedIds(active.map((entry) => entry.id))}
                    disabled={controlsDisabled || !active.length}
                  >
                    Select all active ({active.length})
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setSelectedIds([])}
                    disabled={controlsDisabled || !selectedEntries.length}
                  >
                    Clear selection
                  </button>
                </div>
                <div
                  className="ai-studio-entry-list"
                  role="group"
                  aria-label="Entries to complete"
                  tabIndex={0}
                >
                  {visibleEntries.length ? (
                    visibleEntries.map((entry) => (
                      <label key={entry.id}>
                        <input
                          type="checkbox"
                          disabled={controlsDisabled}
                          checked={selectedSet.has(entry.id)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelectedIds((ids) =>
                              checked
                                ? [...new Set([...ids, entry.id])]
                                : ids.filter((item) => item !== entry.id),
                            );
                          }}
                        />
                        <span>
                          {entry.title} <small>· {displayType(entry)}</small>
                        </span>
                      </label>
                    ))
                  ) : (
                    <p>No active entries match.</p>
                  )}
                </div>
                {visible.length > visibleEntries.length && (
                  <p className="assistant-note">
                    Showing the first 200 matches. Search to narrow the list; Select all active still selects
                    every active entry.
                  </p>
                )}
                <p className="assistant-note">
                  This run previews and processes up to {accountLimit} entries.{' '}
                  {selectedEntries.length > batch.length
                    ? `${selectedEntries.length - batch.length} selected ${selectedEntries.length - batch.length === 1 ? 'entry remains' : 'entries remain'} for a later run. `
                    : ''}
                  Daily account and shared limits may stop a run sooner. Requests and provider failures can
                  consume quota.
                </p>
              </div>
            )}
            <label className="field">
              <span>
                {action === 'create' ? 'Creative brief' : 'Creative guidance'}{' '}
                {action === 'complete' && <small>optional</small>}
              </span>
              <textarea
                disabled={controlsDisabled}
                rows={3}
                maxLength={800}
                value={brief}
                onChange={(event) => setBrief(event.target.value)}
                placeholder={
                  action === 'create'
                    ? 'Describe the characters, places, events, or other ideas you want to create…'
                    : 'For example: focus on motivations and unresolved questions.'
                }
              />
            </label>
            <fieldset className="ai-studio-mode">
              <legend>How should changes be saved?</legend>
              <label>
                <input
                  type="radio"
                  name={`${id}-save`}
                  disabled={controlsDisabled}
                  checked={saveMode === 'review'}
                  onChange={() => setSaveMode('review')}
                />{' '}
                <span>
                  <strong>Review first</strong>
                  <small>Choose entries and individual additions before saving.</small>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-save`}
                  disabled={controlsDisabled}
                  checked={saveMode === 'automatic'}
                  onChange={() => setSaveMode('automatic')}
                />{' '}
                <span>
                  <strong>Automatically save</strong>
                  <small>
                    Add new Draft entries or fill only empty fields; no existing text is replaced.
                  </small>
                </span>
              </label>
            </fieldset>
            <label className="field">
              <span>AI model</span>
              <select
                value={profile}
                disabled={controlsDisabled || !sessionId || availabilityLoading || !availability}
                onChange={(event) => setProfile(event.target.value as AiProfileId)}
              >
                {aiProfiles.map((option) => {
                  const status = availability?.profiles.find((item) => item.id === option.id);
                  const available = !!availability?.ai_enabled && !!status?.configured && !!status.enabled;
                  return (
                    <option key={option.id} value={option.id} disabled={!!availability && !available}>
                      {option.title} · {option.subtitle} —{' '}
                      {status?.model && available ? status.model : 'unavailable'}
                    </option>
                  );
                })}
              </select>
            </label>
            {availabilityLoading && (
              <p className="assistant-note" role="status">
                Checking model configuration…
              </p>
            )}
            {availabilityError && (
              <p className="model-status-error" role="status">
                {availabilityError}{' '}
                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => setAvailabilityRetry((value) => value + 1)}
                >
                  <RefreshCw size={13} /> Retry
                </button>
              </p>
            )}
            {availability && !canRequest && (
              <p className="model-status-error" role="status">
                Choose a configured, enabled model to continue. Configuration is not a live health or billing
                check.
              </p>
            )}
            {!sessionId && (
              <p className="assistant-note">Sign in with a confirmed account to use AI entry studio.</p>
            )}
            <p className="assistant-note">
              Up to {accountLimit} requests per confirmed account per UTC day, subject to a shared limit.
              Creating a batch uses one request; completing entries uses one per entry. Provider failures can
              consume a request. These limits are not a billing cap.
            </p>
            {!canSave && (
              <p className="assistant-error" role="alert">
                Resolve the browser-storage warning or wait for the cloud operation before applying AI
                changes.
              </p>
            )}
            {chosenStatus?.model && !requestFits && (
              <p className="assistant-error" role="alert">
                This request is too large. Shorten the brief or choose an entry with a smaller excerpt.
              </p>
            )}
            <section className="ai-studio-preview" aria-label="Exact AI requests to be sent">
              <strong>Review what will be sent</strong>
              {action === 'complete' && !plan.length && (
                <p>Select at least one saved entry to prepare a request.</p>
              )}
              {plan.map((request, index) => (
                <details key={request.entry?.id ?? 'create'} open={plan.length === 1}>
                  <summary>
                    {request.entry ? `${index + 1}. ${request.entry.title}` : 'New entries request'}
                  </summary>
                  <strong>Request</strong>
                  <pre tabIndex={0}>{request.question}</pre>
                  <strong>Entry context</strong>
                  <pre tabIndex={0}>{request.context || '(No archive excerpt selected.)'}</pre>
                </details>
              ))}
              <details>
                <summary>Fixed instruction sent with every request</summary>
                <pre tabIndex={0}>{assistantInstruction}</pre>
              </details>
            </section>
            <p className="assistant-disclosure">
              <LockKeyhole size={14} aria-hidden="true" />
              <span>
                The displayed requests and excerpts are sent to {chosen.company}; its data and retention
                policies apply. Never include secrets. Cover data, connections, revisions, unsaved drafts and
                other complete entries are not added, but selected text can itself contain image data, links
                or names. AI can invent or misstate details. Existing entries keep their status, including
                Canon; generated entries start as Draft. Changes may sync to your connected cloud archive.
              </span>
            </p>
            <label className="assistant-consent">
              <input
                type="checkbox"
                checked={consent}
                disabled={controlsDisabled || !ready}
                onChange={(event) => setConsentFor(event.target.checked ? consentKey : '')}
              />
              <span>
                I agree to send the displayed {plan.length === 1 ? 'request' : `${plan.length} requests`} to{' '}
                {chosen.company} and{' '}
                {saveMode === 'automatic'
                  ? 'automatically save the eligible additions described above'
                  : 'review suggestions before saving'}
                .
              </span>
            </label>
          </fieldset>
          <div className="settings-actions ai-studio-submit">
            <button
              type="submit"
              className="button button-gold"
              disabled={!ready || !consent || controlsDisabled}
              aria-busy={busy}
            >
              {busy ? (
                <>
                  <LoaderCircle size={16} className="spin" /> Generating…
                </>
              ) : (
                <>
                  <Sparkles size={16} /> Generate {action === 'create' ? 'entries' : 'completions'}
                </>
              )}
            </button>
            {busy && (
              <button
                type="button"
                className="button button-subtle"
                disabled={stopping}
                onClick={() => {
                  stopRequested.current = true;
                  setStopping(true);
                }}
              >
                Stop after current request
              </button>
            )}
          </div>
        </form>
        {progress && (
          <p className="assistant-note" role="status">
            {progress}
            {stopping ? ' · Stopping after this request…' : ''}
          </p>
        )}
        {notice && (
          <p className="ai-studio-notice" role="status">
            {notice} {remaining !== null ? `${remaining} personal requests remain today.` : ''}
          </p>
        )}
        {feedback && (
          <p className="assistant-error" role="alert">
            {feedback}
          </p>
        )}
        {pending && (
          <section className="ai-studio-results" aria-label="AI entry suggestions">
            <h3>Review generated suggestions</h3>
            <p>
              Generated content can be wrong. Select what to keep; unselected suggestions will be discarded.
              Existing text is protected.
            </p>
            {pending.kind === 'create'
              ? pending.entries.map((entry, index) => (
                  <div className="ai-studio-result" key={`${entry.title}-${index}`}>
                    <label className="ai-studio-result-label">
                      <input
                        type="checkbox"
                        checked={pending.selected[index]}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setPending((currentPending) =>
                            currentPending?.kind === 'create'
                              ? {
                                  ...currentPending,
                                  selected: currentPending.selected.map((selected, position) =>
                                    position === index ? checked : selected,
                                  ),
                                }
                              : currentPending,
                          );
                        }}
                      />
                      <strong>
                        Add {entry.title} · {displayType(entry)}
                      </strong>
                    </label>
                    <pre tabIndex={0}>{previewNewEntry(entry)}</pre>
                  </div>
                ))
              : pending.rows.map((row, index) => (
                  <div className="ai-studio-result" key={row.entry.id}>
                    <h4>
                      {row.entry.title} · {displayType(row.entry)}
                    </h4>
                    {!row.changes.length && <p>No eligible additions were suggested for this entry.</p>}
                    {row.changes.map((change) => (
                      <div className="ai-studio-change" key={change.id}>
                        <label className="ai-studio-result-label">
                          <input
                            type="checkbox"
                            checked={row.selected.includes(change.id)}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setPending((currentPending) =>
                                currentPending?.kind === 'complete'
                                  ? {
                                      ...currentPending,
                                      rows: currentPending.rows.map((item, position) =>
                                        position === index
                                          ? {
                                              ...item,
                                              selected: checked
                                                ? [...new Set([...item.selected, change.id])]
                                                : item.selected.filter((key) => key !== change.id),
                                            }
                                          : item,
                                      ),
                                    }
                                  : currentPending,
                              );
                            }}
                          />
                          <strong>{change.label}</strong>
                        </label>
                        <pre tabIndex={0}>{change.value}</pre>
                      </div>
                    ))}
                  </div>
                ))}
            <div className="settings-actions">
              <button
                type="button"
                className="button button-gold"
                disabled={!hasReviewSelection || !canSave}
                onClick={applyReview}
              >
                Apply selected suggestions
              </button>
              <button type="button" className="button button-subtle" onClick={discardReview}>
                Discard suggestions
              </button>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}
