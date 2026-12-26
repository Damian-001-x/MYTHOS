import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Upload } from 'lucide-react';
import { Modal } from './Modal';
import { displayType, entryTypes, workspaceLimits, type EntryType, type Workspace } from '../lib/archive';
import {
  MARKDOWN_IMPORT_LIMITS,
  planMarkdownImport,
  readMarkdownDocument,
  type MarkdownDuplicatePolicy,
  type MarkdownImportIssue,
  type MarkdownImportItem,
  type MarkdownImportResult,
} from '../lib/markdown-import';

type Preview = {
  base: Workspace;
  items: MarkdownImportItem[];
  issues: MarkdownImportIssue[];
  zip?: { skippedReadme: boolean };
};
type Report = {
  imported: number;
  skipped: number;
  unselected: number;
  failed: number;
  rows: Array<{ index: number; fileName: string; message: string }>;
};

export function MarkdownBatchImport({
  workspace,
  storageBlocked,
  cloudBusy,
  onCommit,
}: {
  workspace: Workspace;
  storageBlocked: boolean;
  cloudBusy: boolean;
  onCommit: (
    base: Workspace,
    items: MarkdownImportItem[],
    policy: MarkdownDuplicatePolicy,
  ) => MarkdownImportResult;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const active = useRef(false);
  const readNumber = useRef(0);
  const id = useId();
  const [busy, setBusy] = useState<'files' | 'zip' | null>(null);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [policy, setPolicy] = useState<MarkdownDuplicatePolicy>('skip');
  const [dirty, setDirty] = useState(false);
  const [report, setReport] = useState<Report | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      readNumber.current++;
    };
  }, []);
  useEffect(() => {
    if (!preview || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [preview, dirty]);

  async function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    setMessage('');
    if (files.length > MARKDOWN_IMPORT_LIMITS.files) {
      setMessage('Select no more than 50 Markdown files at a time. No files were read.');
      return;
    }
    if (files.reduce((total, file) => total + file.size, 0) > MARKDOWN_IMPORT_LIMITS.totalBytes) {
      setMessage('Select at most 2 MB of Markdown files at a time. No files were read.');
      return;
    }
    const sequence = ++readNumber.current;
    const base = workspace;
    setBusy('files');
    const results = await Promise.all(files.map((file) => readMarkdownDocument(file)));
    if (!active.current || sequence !== readNumber.current) return;
    if (document.querySelector('dialog[open]')) {
      setBusy(null);
      setMessage('Another dialog opened while reading. Close it and select the Markdown files again.');
      return;
    }
    const items: MarkdownImportItem[] = [];
    const issues: MarkdownImportIssue[] = [];
    results.forEach((result, index) => {
      if (result.ok)
        items.push({
          index,
          fileName: files[index].name,
          ...result.document,
          type: 'Lore',
          customType: '',
          selected: true,
        });
      else issues.push({ index, fileName: files[index].name, message: result.message });
    });
    setPolicy('skip');
    setDirty(false);
    setPreview({ base, items, issues });
    setBusy(null);
  }

  async function chooseZip(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setMessage('');
    const sequence = ++readNumber.current;
    const base = workspace;
    setBusy('zip');
    try {
      const { readMarkdownZip } = await import('../lib/zip-import');
      const result = await readMarkdownZip(file);
      if (!active.current || sequence !== readNumber.current) return;
      if (document.querySelector('dialog[open]')) {
        setMessage('Another dialog opened while reading. Close it and select the ZIP again.');
        return;
      }
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      const items: MarkdownImportItem[] = [];
      const issues: MarkdownImportIssue[] = [];
      result.files.forEach(({ path, result: item }, index) => {
        if (item.ok)
          items.push({
            index,
            fileName: path,
            ...item.document,
            type: 'Lore',
            customType: '',
            selected: true,
          });
        else issues.push({ index, fileName: path, message: item.message });
      });
      setPolicy('skip');
      setDirty(false);
      setPreview({ base, items, issues, zip: { skippedReadme: result.skippedReadme } });
    } catch {
      if (active.current && sequence === readNumber.current)
        setMessage('Could not read this ZIP. No entries were imported.');
    } finally {
      if (active.current && sequence === readNumber.current) setBusy(null);
    }
  }

  function closePreview() {
    if (
      dirty &&
      !window.confirm('Discard the changes made in this import preview? Your files are unchanged.')
    )
      return;
    setPreview(null);
    setMessage('');
  }

  function updateItem(index: number, update: Partial<MarkdownImportItem>) {
    setPreview((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) => (item.index === index ? { ...item, ...update } : item)),
          }
        : current,
    );
    setDirty(true);
    setMessage('');
  }

  const plan = preview ? planMarkdownImport(preview.base, preview.items, policy) : null;
  const changed = !!preview && workspace !== preview.base;
  const exceedsCapacity =
    !!preview && !!plan && preview.base.entries.length + plan.ready > workspaceLimits.entries;
  const orderedRows =
    preview && plan
      ? [
          ...plan.rows.map((row) => ({ kind: 'item' as const, index: row.item.index, row })),
          ...preview.issues.map((issue) => ({ kind: 'issue' as const, index: issue.index, issue })),
        ].sort((a, b) => a.index - b.index)
      : [];

  function commit() {
    if (!preview || !plan || changed || storageBlocked || cloudBusy || exceedsCapacity) return;
    const result = onCommit(preview.base, preview.items, policy);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    const rows = [
      ...result.plan.rows.map((row) => ({
        index: row.item.index,
        fileName: row.item.fileName,
        message:
          row.status === 'ready' && row.snapshot
            ? `Added as “${row.snapshot.title}” (${displayType(row.snapshot)}).`
            : row.message,
      })),
      ...preview.issues.map((issue) => ({ ...issue, message: `Not imported: ${issue.message}` })),
    ].sort((a, b) => a.index - b.index);
    setReport({
      imported: result.plan.ready,
      skipped: result.plan.skipped,
      unselected: result.plan.unselected,
      failed: preview.issues.length,
      rows,
    });
    setPreview(null);
    setDirty(false);
    setMessage('');
  }

  return (
    <>
      <button
        className="button button-subtle"
        type="button"
        disabled={!!busy}
        onClick={() => inputRef.current?.click()}
      >
        <Upload size={15} /> {busy === 'files' ? 'Reading Markdown files…' : 'Import multiple Markdown files'}
      </button>
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        tabIndex={-1}
        accept="text/markdown,.md,.markdown"
        aria-label="Choose multiple Markdown files"
        multiple
        disabled={!!busy}
        onChange={chooseFiles}
      />
      <button
        className="button button-subtle"
        type="button"
        disabled={!!busy}
        onClick={() => zipInputRef.current?.click()}
      >
        <Upload size={15} /> {busy === 'zip' ? 'Reading Markdown ZIP…' : 'Import Markdown ZIP'}
      </button>
      <input
        ref={zipInputRef}
        className="sr-only"
        type="file"
        tabIndex={-1}
        accept="application/zip,.zip"
        aria-label="Choose a Markdown ZIP"
        disabled={!!busy}
        onChange={chooseZip}
      />
      {message && !preview && (
        <p className="form-error markdown-import-feedback" role="alert">
          {message}
        </p>
      )}
      {preview && plan && (
        <Modal title="Preview Markdown import" eyebrow="ADD TO THIS ARCHIVE" wide onClose={closePreview}>
          <div className="simple-form markdown-import">
            <p className="modal-intro">
              Files are read on this device. Each selected file becomes a new Draft entry; existing entries
              are never replaced. A leading level-one heading becomes the name, otherwise the filename is
              used. Notes are imported as text, not interpreted metadata. Images, attachments and links
              between files are not imported as assets or connections. A connected archive will queue these
              entries for cloud sync. Export JSON first if you need a backup.
            </p>
            {preview.zip && (
              <p className="settings-description">
                The ZIP is a source of Markdown files, not a restorable backup; non-Markdown files are
                ignored.
                {preview.zip.skippedReadme &&
                  ' A top-level README was also skipped because the ZIP contains an entries folder.'}
              </p>
            )}
            <fieldset className="markdown-import-policy">
              <legend>Matching titles</legend>
              <p>
                Titles are lowercased and Unicode-normalized for comparison, including archived entries. This
                matches titles, not file contents or aliases.
              </p>
              <label>
                <input
                  type="radio"
                  name={`${id}-duplicates`}
                  checked={policy === 'skip'}
                  onChange={() => {
                    setPolicy('skip');
                    setDirty(true);
                  }}
                />
                Skip matching titles (recommended)
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-duplicates`}
                  checked={policy === 'keep'}
                  onChange={() => {
                    setPolicy('keep');
                    setDirty(true);
                  }}
                />
                Keep matching titles as separate entries
              </label>
            </fieldset>
            {preview.items.length > 0 && (
              <label className="field markdown-import-bulk-type">
                <span>Set every file's entry type</span>
                <select
                  value=""
                  onChange={(event) => {
                    const type = event.currentTarget.value as EntryType;
                    if (!entryTypes.includes(type)) return;
                    setPreview((current) =>
                      current
                        ? { ...current, items: current.items.map((item) => ({ ...item, type })) }
                        : current,
                    );
                    setDirty(true);
                  }}
                >
                  <option value="">Choose a type…</option>
                  {entryTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="markdown-import-count" aria-live="polite">
              {plan.ready} ready · {plan.skipped} duplicate{plan.skipped === 1 ? '' : 's'} skipped ·{' '}
              {plan.unselected} not selected · {plan.invalid} need attention · {preview.issues.length} failed
            </p>
            {changed && (
              <p className="form-error" role="alert">
                This archive changed after the files were selected. Close this preview and select them again;
                nothing has been imported.
              </p>
            )}
            {storageBlocked && (
              <p className="form-error" role="alert">
                Browser storage needs attention before importing. Export or recover your current archive
                first.
              </p>
            )}
            {cloudBusy && (
              <p className="form-error" role="alert">
                Wait for the account or cloud operation to finish before importing.
              </p>
            )}
            {exceedsCapacity && (
              <p className="form-error" role="alert">
                These entries would exceed the {workspaceLimits.entries.toLocaleString()}-entry limit,
                including archived entries. Deselect some files; nothing has been imported.
              </p>
            )}
            {message && (
              <p className="form-error" role="alert">
                {message}
              </p>
            )}
            <ol className="markdown-import-list">
              {orderedRows.map((ordered) => {
                if (ordered.kind === 'issue') {
                  const issue = ordered.issue;
                  return (
                    <li key={issue.index} className="markdown-import-item markdown-import-failed">
                      <strong>{issue.fileName}</strong> <small>· File {issue.index + 1}</small>
                      <p>Not imported: {issue.message}</p>
                    </li>
                  );
                }
                const row = ordered.row;
                const item = row.item;
                const nameId = `${id}-name-${item.index}`;
                const typeId = `${id}-type-${item.index}`;
                const customId = `${id}-custom-${item.index}`;
                return (
                  <li key={item.index} className="markdown-import-item">
                    <label className="markdown-import-include">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={(event) =>
                          updateItem(item.index, { selected: event.currentTarget.checked })
                        }
                      />
                      <span>
                        <strong>{item.fileName}</strong> <small>· File {item.index + 1}</small>
                      </span>
                    </label>
                    <p
                      className={`markdown-import-row-status ${row.status === 'invalid' ? 'is-invalid' : ''}`}
                    >
                      {row.message}
                    </p>
                    <div className="markdown-import-fields">
                      <label className="field" htmlFor={nameId}>
                        <span>Entry name for file {item.index + 1}</span>
                        <input
                          id={nameId}
                          value={item.title}
                          disabled={!item.selected}
                          onChange={(event) => updateItem(item.index, { title: event.currentTarget.value })}
                        />
                      </label>
                      <label className="field" htmlFor={typeId}>
                        <span>Entry type for file {item.index + 1}</span>
                        <select
                          id={typeId}
                          value={item.type}
                          disabled={!item.selected}
                          onChange={(event) =>
                            updateItem(item.index, { type: event.currentTarget.value as EntryType })
                          }
                        >
                          {entryTypes.map((type) => (
                            <option key={type} value={type}>
                              {type}
                            </option>
                          ))}
                        </select>
                      </label>
                      {item.type === 'Custom' && (
                        <label className="field" htmlFor={customId}>
                          <span>Custom type for file {item.index + 1}</span>
                          <input
                            id={customId}
                            value={item.customType}
                            disabled={!item.selected}
                            onChange={(event) =>
                              updateItem(item.index, { customType: event.currentTarget.value })
                            }
                          />
                        </label>
                      )}
                    </div>
                    <details>
                      <summary>Preview notes for file {item.index + 1}</summary>
                      <pre>{item.body || '(No notes)'}</pre>
                    </details>
                  </li>
                );
              })}
            </ol>
            <div className="modal-actions">
              <button type="button" className="button button-ghost" onClick={closePreview}>
                Cancel
              </button>
              <button
                type="button"
                className="button button-gold"
                disabled={
                  !plan.ready || !!plan.invalid || changed || storageBlocked || cloudBusy || exceedsCapacity
                }
                onClick={commit}
              >
                Import {plan.ready} {plan.ready === 1 ? 'entry' : 'entries'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {report && (
        <Modal title="Markdown import report" eyebrow="IMPORT COMPLETE" wide onClose={() => setReport(null)}>
          <div className="simple-form markdown-import">
            <p className="modal-intro">
              Added to the current in-memory archive. Check browser storage and cloud sync status before
              leaving, and export a JSON backup. The source files were not changed.
            </p>
            <p className="markdown-import-count" role="status">
              {report.imported} added · {report.skipped} duplicate{report.skipped === 1 ? '' : 's'} skipped ·{' '}
              {report.unselected} not selected · {report.failed} failed
            </p>
            <ol className="markdown-import-list">
              {report.rows.map((row) => (
                <li key={row.index} className="markdown-import-item">
                  <strong>{row.fileName}</strong> <small>· File {row.index + 1}</small>
                  <p>{row.message}</p>
                </li>
              ))}
            </ol>
            <div className="modal-actions">
              <button type="button" className="button button-gold" onClick={() => setReport(null)}>
                Done
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
