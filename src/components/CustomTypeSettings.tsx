import { useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Compass, Flame, Gem, Plus, Shield, Star, Trash2 } from 'lucide-react';
import { createId, customTypeIcons, DETAIL_FIELD_LIMIT, type CustomTypeDefinition } from '../lib/archive';
import { Modal } from './Modal';

const icons = { star: Star, book: BookOpen, compass: Compass, shield: Shield, flame: Flame, gem: Gem };
type Editor = {
  id: string;
  name: string;
  icon: CustomTypeDefinition['icon'];
  fieldsText: string;
  original: CustomTypeDefinition | null;
};

export function CustomTypeSettings({
  definitions,
  onSave,
  onDelete,
  onDirtyChange,
  scopeChangeNotice,
  onDismissNotice,
}: {
  definitions: CustomTypeDefinition[];
  onSave: (definition: CustomTypeDefinition, original: CustomTypeDefinition | null) => string | null;
  onDelete: (id: string) => boolean;
  onDirtyChange: (dirty: boolean) => void;
  scopeChangeNotice: boolean;
  onDismissNotice: () => void;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState('');
  const dirty =
    !!editor &&
    (editor.original
      ? editor.name !== editor.original.name ||
        editor.icon !== editor.original.icon ||
        editor.fieldsText !== editor.original.fields.join('\n')
      : !!editor.name || !!editor.fieldsText || editor.icon !== 'star');
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function cancel() {
    if (dirty && !window.confirm('Discard the unsaved template changes?')) return;
    setEditor(null);
    setError('');
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const name = editor.name.trim();
    const fields = editor.fieldsText
      .split(/\r?\n/)
      .map((field) => field.trim())
      .filter(Boolean);
    if (!name || name.length > 60) {
      setError('Give the template a name of 1–60 characters.');
      return;
    }
    if (fields.length > DETAIL_FIELD_LIMIT || fields.some((field) => field.length > 60)) {
      setError(`Use at most ${DETAIL_FIELD_LIMIT} field names, each no longer than 60 characters.`);
      return;
    }
    if (new Set(fields.map((field) => field.toLocaleLowerCase())).size !== fields.length) {
      setError('Remove repeated field names; case differences count as repeats.');
      return;
    }
    const result = onSave({ id: editor.id, name, icon: editor.icon, fields }, editor.original);
    if (result) {
      setError(result);
      return;
    }
    setEditor(null);
    setError('');
  }

  return (
    <section className="settings-card custom-type-settings" aria-labelledby="custom-type-settings-heading">
      <div className="settings-title">
        <span className="settings-icon">
          <Star size={19} />
        </span>
        <div>
          <h2 id="custom-type-settings-heading">Custom type templates</h2>
          <p>Define reusable names and detail prompts for this universe.</p>
        </div>
      </div>
      <p className="settings-description">
        Templates belong to this archive and are included in JSON backups and private cloud sync. Applying one
        in the entry editor adds ordinary blank details without replacing existing values. The icon identifies
        the template; entries are not linked to it, so later edits or deletion never change saved entries.
      </p>
      {scopeChangeNotice && (
        <div className="custom-type-scope-notice" role="status">
          <span>
            The account or archive changed. Unsaved template edits were discarded rather than carried into the
            new scope. Saved templates and entries were not changed by the editor.
          </span>
          <button type="button" className="text-button" onClick={onDismissNotice}>
            Dismiss
          </button>
        </div>
      )}
      {definitions.length ? (
        <ul className="custom-type-list">
          {definitions.map((definition) => {
            const Icon = icons[definition.icon];
            return (
              <li key={definition.id}>
                <div>
                  <strong>
                    <Icon size={15} aria-hidden="true" /> {definition.name}
                  </strong>
                  <small>
                    {definition.fields.length ? definition.fields.join(' · ') : 'No suggested detail fields'}
                  </small>
                </div>
                <div className="settings-actions">
                  <button
                    type="button"
                    className="text-button"
                    disabled={!!editor}
                    onClick={() => {
                      setError('');
                      setEditor({
                        id: definition.id,
                        name: definition.name,
                        icon: definition.icon,
                        fieldsText: definition.fields.join('\n'),
                        original: definition,
                      });
                    }}
                  >
                    Edit {definition.name} template
                  </button>
                  <button
                    type="button"
                    className="text-button cloud-delete"
                    disabled={!!editor}
                    onClick={() => onDelete(definition.id)}
                  >
                    <Trash2 size={14} /> Delete {definition.name} template
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty-inline">No custom type templates yet.</p>
      )}
      <button
        type="button"
        className="button button-subtle"
        disabled={!!editor}
        onClick={() => {
          setError('');
          setEditor({ id: createId(), name: '', icon: 'star', fieldsText: '', original: null });
        }}
      >
        <Plus size={15} /> New custom type template
      </button>
      {editor && (
        <Modal
          title={editor.original ? 'Edit custom type template' : 'New custom type template'}
          eyebrow="CUSTOM TYPES"
          hideAssistant
          onClose={cancel}
        >
          <form className="custom-type-form" onSubmit={submit}>
            <p>
              Changes are not saved until you select Save template. An account or archive change discards
              unsaved template edits.
            </p>
            <label className="field">
              <span>Template name</span>
              <input
                autoFocus
                maxLength={60}
                value={editor.name}
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                placeholder="e.g. Vehicle"
              />
            </label>
            <label className="field">
              <span>Template icon</span>
              <select
                value={editor.icon}
                onChange={(event) =>
                  setEditor({ ...editor, icon: event.target.value as CustomTypeDefinition['icon'] })
                }
              >
                {customTypeIcons.map((icon) => (
                  <option value={icon} key={icon}>
                    {icon[0].toUpperCase() + icon.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>
                Suggested detail names <small>one per line, up to 30</small>
              </span>
              <textarea
                rows={5}
                maxLength={1830}
                value={editor.fieldsText}
                onChange={(event) => setEditor({ ...editor, fieldsText: event.target.value })}
                placeholder={'Crew\nRange\nPower source'}
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="settings-actions">
              <button type="submit" className="button button-gold">
                Save template
              </button>
              <button type="button" className="button button-subtle" onClick={cancel}>
                Cancel template
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
