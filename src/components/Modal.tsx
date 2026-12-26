import { useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { Sparkles, X } from 'lucide-react';
import { AssistantLauncherContext } from './AssistantLauncherContext';
import type { AssistantSource } from '../lib/assistant-context';

export function Modal({
  title,
  eyebrow,
  onClose,
  children,
  wide = false,
  drawer = false,
  hideAssistant = false,
  assistantLabel = 'Ask AI — open assistant',
  assistantText = 'Ask AI',
  assistantContext,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  drawer?: boolean;
  hideAssistant?: boolean;
  assistantLabel?: string;
  assistantText?: string;
  assistantContext?: () => AssistantSource;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const capturedFocus = useRef(false);
  const titleId = useId();
  const assistant = useContext(AssistantLauncherContext);
  useEffect(() => {
    const dialog = ref.current;
    if (!capturedFocus.current) {
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      capturedFocus.current = true;
    }
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      // Native restoration is unreliable if React's Strict Mode reopens a
      // dialog. Explicitly restore the opener, including one in a lower modal.
      const opener = previousFocus.current;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal-wide' : ''} ${drawer ? 'modal-drawer' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const dialog = event.currentTarget;
        const focusable = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(
          (element) =>
            !element.closest('[inert]') &&
            element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility !== 'hidden',
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (
          event.shiftKey &&
          (document.activeElement === first || !dialog.contains(document.activeElement))
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-header">
        <div>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h2 id={titleId}>{title}</h2>
        </div>
        <div className="modal-header-actions">
          {assistant && !hideAssistant && (
            <button
              type="button"
              className="modal-assistant-button"
              aria-label={assistantLabel}
              title={assistant.blocked ? 'Wait for the current cloud operation to finish.' : assistantLabel}
              disabled={assistant.blocked}
              onClick={() => assistant.open(assistantContext?.())}
            >
              <Sparkles size={15} aria-hidden="true" /> <span>{assistantText}</span>
            </button>
          )}
          <button
            type="button"
            className="icon-button close-button"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={19} />
          </button>
        </div>
      </div>
      {children}
    </dialog>
  );
}
