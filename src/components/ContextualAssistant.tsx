import { useState } from 'react';
import type { CloudArchive } from '../hooks/useCloudArchive';
import { assistantContext, assistantPrompts, type AssistantSource } from '../lib/assistant-context';
import { AssistantRequest, type AssistantActivity } from './Assistant';
import { Modal } from './Modal';

/** Rendered beside, never inside, an editor's form or dialog. */
export function ContextualAssistant({
  area,
  areaLabel,
  source,
  cloud,
  onClose,
  signInMessage,
  noSourceMessage,
}: {
  area: string;
  areaLabel: string;
  source?: AssistantSource;
  cloud: Pick<CloudArchive, 'session'>;
  onClose: () => void;
  signInMessage?: string;
  noSourceMessage?: string;
}) {
  const [includeSource, setIncludeSource] = useState(Boolean(source));
  const [activity, setActivity] = useState<AssistantActivity>({
    busy: false,
    hasQuestion: false,
    hasAnswer: false,
  });
  const selected = includeSource ? source : undefined;
  function close() {
    if (
      activity.busy &&
      !window.confirm(
        'A request is already in progress. Closing hides its response but cannot stop content already sent to the provider. Close anyway?',
      )
    )
      return;
    if (
      !activity.busy &&
      (activity.hasQuestion || activity.hasAnswer) &&
      !window.confirm(
        'Close the assistant and discard this question and any suggestion? Your archive is unchanged.',
      )
    )
      return;
    onClose();
  }
  return (
    <Modal title="Ask the assistant" eyebrow="ON YOUR TERMS" onClose={close} wide hideAssistant>
      <div className="contextual-assistant">
        <p className="contextual-assistant-intro">
          You’re in <strong>{areaLabel}</strong>. Choose a question, review the exact context, and consent
          before sending anything to a model. Suggestions never change your archive.
        </p>
        {source ? (
          <div className="contextual-source">
            <label className="assistant-consent">
              <input
                type="checkbox"
                checked={includeSource}
                disabled={activity.busy}
                onChange={(event) => setIncludeSource(event.target.checked)}
              />
              <span>
                {source.kind === 'draft'
                  ? 'Include the current editor excerpt (may contain unsaved changes)'
                  : source.kind === 'graph'
                    ? 'Include the focused entry and filtered direct connections'
                    : source.kind === 'collection'
                      ? 'Include this collection’s description and visible member names'
                      : 'Include this entry excerpt'}
              </span>
            </label>
            <p className="assistant-note">
              {source.kind === 'graph'
                ? 'The preview can include linked entry names and relationship types, including hidden nodes. Other entries’ notes are excluded.'
                : source.kind === 'collection'
                  ? 'The preview includes the collection name, description, and up to the first 10 visible member names and types. Member notes and archived members are excluded.'
                  : 'The preview can include the title, type, status, summary, and the first 5,000 characters of notes. Images, details, aliases, and other entries are excluded.'}
            </p>
          </div>
        ) : (
          <p className="assistant-note">
            {noSourceMessage ??
              'No archive excerpt is selected. The app area and anything you type will be included in the request.'}
          </p>
        )}
        <AssistantRequest
          cloud={cloud}
          context={assistantContext(areaLabel, selected)}
          initialQuestion=""
          prompts={assistantPrompts(area, selected)}
          onActivityChange={setActivity}
          signInMessage={signInMessage}
        />
      </div>
    </Modal>
  );
}
