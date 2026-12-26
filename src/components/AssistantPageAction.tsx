import { useContext } from 'react';
import { Sparkles } from 'lucide-react';
import type { AssistantSource } from '../lib/assistant-context';
import { AssistantLauncherContext } from './AssistantLauncherContext';

export function AssistantPageAction({ label, source }: { label: string; source?: () => AssistantSource }) {
  const assistant = useContext(AssistantLauncherContext);
  if (!assistant) return null;
  return (
    <button
      type="button"
      className="button button-subtle contextual-page-button"
      disabled={assistant.blocked}
      title={assistant.blocked ? 'Wait for the current cloud operation to finish.' : undefined}
      onClick={() => assistant.open(source?.())}
    >
      <Sparkles size={15} aria-hidden="true" /> {label}
    </button>
  );
}
