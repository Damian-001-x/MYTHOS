import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { readAiSlots, removeAiSlot, saveAiSlot, type AiSlots, type AiSlotStatus } from '../lib/admin';
import type { AiProvider } from '../lib/assistant';

const providers: { id: AiProvider; name: string; hint: string }[] = [
  { id: 'gemini', name: 'Gemini', hint: 'Google · primary and optional alternate model' },
  { id: 'openai', name: 'OpenAI', hint: 'OpenAI · chat-completions model' },
  { id: 'anthropic', name: 'Claude', hint: 'Anthropic · Messages model' },
];

function modelIsValid(provider: AiProvider, value: string): boolean {
  return (
    /^[a-zA-Z0-9._:-]{1,100}$/.test(value) &&
    !/^(sk-|AIza)/i.test(value) &&
    (provider !== 'gemini' || /^gemini-[a-zA-Z0-9._-]+$/.test(value))
  );
}

function ProviderSlot({
  provider,
  name,
  hint,
  slot,
  loading,
  onChange,
}: {
  provider: AiProvider;
  name: string;
  hint: string;
  slot: AiSlotStatus;
  loading: boolean;
  onChange: () => void;
}) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(slot.model ?? '');
  const [alternate, setAlternate] = useState(slot.alternate_model ?? '');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const dirty = useRef(false);

  useEffect(() => {
    if (!dirty.current) {
      setModel(slot.model ?? '');
      setAlternate(slot.alternate_model ?? '');
    }
  }, [slot.model, slot.alternate_model]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || loading) return;
    setError('');
    setFeedback('');
    const secret = apiKey.trim();
    const primary = model.trim();
    const extra = alternate.trim();
    if (
      !modelIsValid(provider, primary) ||
      (extra && (provider !== 'gemini' || !modelIsValid(provider, extra)))
    ) {
      setError('Enter valid model IDs, not URLs or API keys. Gemini model IDs must start with gemini-.');
      return;
    }
    if (
      (!slot.has_key && !secret) ||
      (secret && (secret.length < 8 || secret.length > 2048 || !/^[!-~]+$/.test(secret)))
    ) {
      setError('Enter a valid API key with no spaces or line breaks.');
      return;
    }
    if (
      !window.confirm(
        `Save the ${name} slot for the whole system? Confirmed users can use this provider within the existing limits. Provider charges may apply.`,
      )
    )
      return;
    setWorking(true);
    try {
      await saveAiSlot(provider, secret || null, primary, extra || null);
      dirty.current = false;
      setFeedback(`${name} slot saved. This does not verify the key, model, or billing.`);
      onChange();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the provider slot.');
    } finally {
      setApiKey('');
      setWorking(false);
    }
  }

  async function remove() {
    if (working || loading || !slot.has_key) return;
    if (
      !window.confirm(
        `Remove the stored ${name} key and models? An existing server environment configuration may become active instead. Removing it here does not revoke the key with the provider.`,
      )
    )
      return;
    setWorking(true);
    setError('');
    setFeedback('');
    try {
      await removeAiSlot(provider);
      dirty.current = false;
      setModel('');
      setAlternate('');
      setFeedback(`${name} slot removed. Revoke the old key with the provider if necessary.`);
      onChange();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not remove the provider slot.');
    } finally {
      setApiKey('');
      setWorking(false);
    }
  }

  return (
    <details
      className="ai-key-slot"
      onToggle={(event) => {
        if (!event.currentTarget.open) setApiKey('');
      }}
    >
      <summary>
        <span>
          <strong>{name}</strong>
          <small>{hint}</small>
        </span>
        <span className="ai-slot-status">{slot.has_key ? 'Key saved' : 'No in-app key'}</span>
      </summary>
      <form className="ai-key-form" onSubmit={(event) => void submit(event)}>
        <p className="assistant-note">
          {slot.has_key
            ? 'Leave the key blank to keep the saved key. Enter a new one to rotate it; the old value cannot be shown.'
            : 'Add a key and a model ID to activate this in-system slot.'}
        </p>
        <fieldset disabled={working || loading}>
          <label className="field">
            <span>
              {name} API key {slot.has_key ? '(optional replacement)' : ''}
            </span>
            <input
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              maxLength={2048}
              value={apiKey}
              required={!slot.has_key}
              onChange={(event) => {
                dirty.current = true;
                setApiKey(event.target.value);
              }}
            />
          </label>
          <label className="field">
            <span>
              {name} {provider === 'gemini' ? 'primary ' : ''}model ID
            </span>
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={100}
              required
              placeholder={provider === 'gemini' ? 'gemini-…' : 'Enter a supported model ID'}
              value={model}
              onChange={(event) => {
                dirty.current = true;
                setModel(event.target.value);
              }}
            />
          </label>
          {provider === 'gemini' && (
            <label className="field">
              <span>Gemini alternate model ID (optional)</span>
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                placeholder="gemini-…"
                value={alternate}
                onChange={(event) => {
                  dirty.current = true;
                  setAlternate(event.target.value);
                }}
              />
            </label>
          )}
          <div className="settings-actions">
            <button className="button button-gold" type="submit">
              Save {name} slot
            </button>
            {slot.has_key && (
              <button className="button button-subtle" type="button" onClick={() => void remove()}>
                Remove {name} slot
              </button>
            )}
          </div>
        </fieldset>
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
      </form>
    </details>
  );
}

export function AiKeySlots({
  accountId,
  refreshVersion,
  onRefresh,
}: {
  accountId: string | undefined;
  refreshVersion: number;
  onRefresh: () => void;
}) {
  const [slots, setSlots] = useState<AiSlots | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    setLoading(true);
    readAiSlots()
      .then((result) => {
        if (active) {
          setSlots(result);
          setError('');
        }
      })
      .catch(() => {
        if (active) {
          setSlots(null);
          setError('Provider slots are unavailable. Check the database setup and your access.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountId, refreshVersion]);

  return (
    <section className="settings-card ai-admin-card" aria-labelledby="admin-key-slots">
      <div className="settings-title">
        <span className="settings-icon">
          <KeyRound size={19} />
        </span>
        <div>
          <h2 id="admin-key-slots">AI provider keys</h2>
          <p>Write-only credentials for the shared assistant.</p>
        </div>
      </div>
      <p className="assistant-note ai-key-intro">
        Only the verified administrator can change these slots. Keys are sent securely to Supabase Vault,
        encrypted at rest, and never shown again. Confirmed users can use configured models within the shared
        limits. An in-app slot overrides that provider’s server environment settings.
      </p>
      {loading && !slots && (
        <p className="assistant-note" role="status">
          Loading provider slots…
        </p>
      )}
      {error && (
        <p className="assistant-error" role="alert">
          {error}
        </p>
      )}
      {slots && (
        <div className="ai-key-slots">
          {providers.map(({ id, name, hint }) => (
            <ProviderSlot
              key={id}
              provider={id}
              name={name}
              hint={hint}
              slot={slots[id]}
              loading={loading}
              onChange={onRefresh}
            />
          ))}
        </div>
      )}
      <p className="assistant-note ai-key-footnote">
        Choose models supported by your account and region. Saving is not a live key, provider, or billing
        test. Use a trusted device and do not share keys in chat or source control.
      </p>
    </section>
  );
}
