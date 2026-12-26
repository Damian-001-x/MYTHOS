import { useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { Modal } from './Modal';

/** The HTML is an escaped snapshot, not executable archive content. */
export function PrintArchive({ html, onClose }: { html: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const printButton = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  function print() {
    try {
      const target = frame.current?.contentWindow;
      if (!target || typeof target.print !== 'function') throw new Error('Printing is unavailable');
      target.focus();
      target.print();
      printButton.current?.focus();
    } catch {
      setError(
        'Could not open the print dialog. Export the readable HTML and use your browser’s print command.',
      );
    }
  }

  return (
    <Modal title="Print or save as PDF" eyebrow="READING COPY" wide hideAssistant onClose={onClose}>
      <div className="simple-form print-archive">
        <p className="modal-intro">
          This preview is created on your device. Choose <strong>Save as PDF</strong> in your browser’s print
          dialog if available. The copy includes active entries and uploaded covers; notes are shown as
          Markdown source. Collections, archived entries, revisions and bundled sample images are omitted. It
          is not a backup; export JSON to restore your archive.
        </p>
        <iframe
          ref={frame}
          title="Printable archive preview"
          className="print-archive-preview"
          sandbox="allow-same-origin allow-modals"
          tabIndex={-1}
          srcDoc={html}
          onLoad={() => setReady(true)}
        />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="settings-actions">
          <button
            ref={printButton}
            type="button"
            className="button button-gold"
            disabled={!ready}
            onClick={print}
          >
            <Printer size={15} /> Open print dialog
          </button>
          <button type="button" className="button button-subtle" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
