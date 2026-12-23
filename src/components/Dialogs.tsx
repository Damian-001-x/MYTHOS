import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bold,
  BookOpen,
  Check,
  Clock3,
  CloudUpload,
  EyeOff,
  Heading2,
  Heart,
  ImagePlus,
  Italic,
  Link2,
  List,
  MessageSquareText,
  PenLine,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from './Modal';
import { EntryImage, Status, TypeIcon } from './Visuals';
import { CompareWithCurrent, RevisionWorkbench } from './RevisionComparison';
import { EntryActionMenu } from './EntryActionMenu';
import { MarkdownNotes } from './MarkdownNotes';
import {
  imageMimeFromHeader,
  inspectLargeImage,
  MAX_IMAGE_INPUT_BYTES,
  MAX_STORED_IMAGE_BYTES,
  optimizeCoverImage,
  readImageDataUrl,
} from '../lib/images';
import { assistantEntryExcerpt } from '../lib/assistant-context';
import { saveCloudDraft } from '../lib/cloud-drafts';
import type { CloudArchive } from '../hooks/useCloudArchive';
import { moveCollectionEntry } from '../lib/collection-order';
import { globalSearchSorts, sortGlobalSearchResults, type GlobalSearchSort } from '../lib/global-search-sort';
import { detailTemplateGroups, suggestDetails } from '../lib/detail-templates';
import {
  draftKey,
  draftSchema,
  readDraft,
  removeDraft,
  writeDraft,
  type DraftCleanup,
  type RecoverableDraft,
} from '../lib/drafts';
import {
  canonStatuses,
  datePrecisions,
  DETAIL_FIELD_LIMIT,
  displayType,
  entryTypes,
  fieldTemplates,
  formatRelative,
  searchEntries,
  snapshotEntry,
  snapshotSchema,
  type Collection,
  type CustomTypeDefinition,
  type Entry,
  type EntrySnapshot,
  type EntryType,
  type Relationship,
  type Workspace,
} from '../lib/archive';

const notesLimit = 50_000;
const notesLimitError = 'Story & notes can contain at most 50,000 characters.';

function useGuardedClose(dirty: boolean, onClose: () => void) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  return () => {
    if (!dirty || window.confirm('Discard your unsaved changes?')) onClose();
  };
}

const emptySnapshot = (type: EntryType): EntrySnapshot => ({
  title: '',
  type,
  customType: '',
  aliases: [],
  fields: [],
  summary: '',
  body: '',
  status: 'Draft',
  tags: [],
  image: '',
  eventDate: '',
  eventEndDate: '',
  datePrecision: 'Unspecified',
  eventCalendar: '',
  eventEra: '',
  eventOrder: null,
});

export function EntryEditor({
  entry,
  entries,
  customTypeDefinitions,
  draft,
  recovered,
  defaultType,
  draftScope,
  cloud,
  onClose,
  onSave,
}: {
  entry?: Entry;
  entries: Entry[];
  customTypeDefinitions: CustomTypeDefinition[];
  draft?: Pick<EntrySnapshot, 'title' | 'body'>;
  recovered?: RecoverableDraft;
  defaultType: EntryType;
  draftScope: string;
  cloud: Pick<CloudArchive, 'session' | 'busy'>;
  onClose: () => void;
  onSave: (entry: EntrySnapshot, cleanup?: DraftCleanup[]) => string | null;
}) {
  const [editorState, setEditorState] = useState<{
    form: EntrySnapshot;
    detailMessage: string;
    templateMessage: string;
  }>(() => ({
    form: entry
      ? snapshotEntry(entry)
      : recovered
        ? recovered.value.form
        : { ...emptySnapshot(defaultType), ...draft },
    detailMessage: '',
    templateMessage: '',
  }));
  const { form, detailMessage, templateMessage } = editorState;
  const [tags, setTags] = useState(recovered?.value.tags ?? form.tags.join(', '));
  const [aliases, setAliases] = useState(recovered?.value.aliases ?? form.aliases.join(', '));
  const [linkTarget, setLinkTarget] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState('');
  const [imageLoading, setImageLoading] = useState(false);
  const [imageNotice, setImageNotice] = useState('');
  const [cloudDraftBusy, setCloudDraftBusy] = useState(false);
  const [cloudDraftMessage, setCloudDraftMessage] = useState<{ text: string; error: boolean } | null>(null);
  const cloudUser = cloud.session?.user.id ?? '';
  const cloudUserRef = useRef(cloudUser);
  const cloudDraftGeneration = useRef(0);
  const cloudDraftMounted = useRef(false);
  cloudUserRef.current = cloudUser;
  useEffect(() => {
    cloudDraftMounted.current = true;
    return () => {
      cloudDraftMounted.current = false;
      cloudDraftGeneration.current += 1;
    };
  }, []);
  useEffect(() => {
    cloudDraftGeneration.current += 1;
    setCloudDraftBusy(false);
    setCloudDraftMessage(null);
  }, [cloudUser, draftScope]);
  const imageTask = useRef(0);
  useEffect(
    () => () => {
      imageTask.current += 1;
    },
    [],
  );
  const entryId = entry?.id ?? null;
  const customTypesId = useId();
  const [selectedCustomTemplate, setSelectedCustomTemplate] = useState('');
  const reusableCustomTypes = useMemo(() => {
    const names = new Map<string, string>();
    for (const definition of customTypeDefinitions)
      names.set(definition.name.toLocaleLowerCase(), definition.name);
    for (const item of entries) {
      const name = item.type === 'Custom' && !item.archivedAt ? item.customType.trim() : '';
      if (name && !names.has(name.toLocaleLowerCase())) names.set(name.toLocaleLowerCase(), name);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }, [entries, customTypeDefinitions]);
  const reusableCustomFields = useMemo(() => {
    if (form.type !== 'Custom' || !form.customType.trim()) return [];
    const seen = new Set(form.fields.map((field) => field.label.trim().toLocaleLowerCase()));
    const names: string[] = [];
    for (const item of entries) {
      if (
        item.id === entryId ||
        item.archivedAt ||
        item.type !== 'Custom' ||
        item.customType.trim().toLocaleLowerCase() !== form.customType.trim().toLocaleLowerCase()
      )
        continue;
      for (const field of item.fields) {
        const name = field.label.trim();
        if (name && !seen.has(name.toLocaleLowerCase())) {
          seen.add(name.toLocaleLowerCase());
          names.push(name);
        }
      }
    }
    return names.slice(0, Math.max(0, DETAIL_FIELD_LIMIT - form.fields.length));
  }, [entries, entryId, form.type, form.customType, form.fields]);
  const existingDetailNames = new Set(form.fields.map((field) => field.label.trim().toLocaleLowerCase()));
  const key = draftKey(draftScope, entryId);
  const [candidate, setCandidate] = useState(() => {
    const found = readDraft(draftScope, entryId);
    return found && recovered?.cleanup?.key === found.key && recovered.cleanup.raw === found.raw
      ? null
      : found;
  });
  const [retireRecovered, setRetireRecovered] = useState(!!recovered?.cleanup);
  const [candidateError, setCandidateError] = useState('');
  const lastDraft = useRef<string | null>(
    candidate?.raw ?? (recovered?.cleanup?.key === key ? recovered.cleanup.raw : null),
  );
  const [draftStatus, setDraftStatus] = useState<'idle' | 'waiting' | 'saved' | 'conflict' | 'unavailable'>(
    'idle',
  );
  const original = useRef(draft || recovered ? '' : JSON.stringify({ form, tags, aliases }));
  const formDirty = JSON.stringify({ form, tags, aliases }) !== original.current;
  const dirty = imageLoading || formDirty;
  const guardedClose = useGuardedClose(dirty, () => {
    // Closing an unresolved recovery prompt leaves the existing draft untouched.
    if (!candidate) removeDraft(key, lastDraft.current);
    onClose();
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const update = <K extends keyof EntrySnapshot>(key: K, value: EntrySnapshot[K]) =>
    setEditorState((current) => ({ ...current, form: { ...current.form, [key]: value } }));
  const setDetailMessage = (message: string) =>
    setEditorState((current) => ({ ...current, detailMessage: message }));

  function addSuggestedDetails(labels: readonly string[]) {
    // Calculate against the latest form and update feedback atomically, even if
    // two actions are queued together. Never replace existing names or values.
    setEditorState((current) => {
      const result = suggestDetails(current.form.fields, labels);
      if (result.status === 'present') {
        return {
          ...current,
          detailMessage: 'Those detail names are already present; no values were changed.',
        };
      }
      if (result.status === 'limit') {
        return {
          ...current,
          detailMessage: `This set needs ${result.needed} open ${result.needed === 1 ? 'detail slot' : 'detail slots'}, but only ${result.available} ${result.available === 1 ? 'remains' : 'remain'}. Remove details or choose individual prompts; nothing was changed.`,
        };
      }
      return {
        ...current,
        form: { ...current.form, fields: result.fields },
        detailMessage: `Added ${result.count} ${result.count === 1 ? 'detail' : 'details'}. Existing values were kept.`,
      };
    });
  }

  function applyCustomTemplate() {
    const template = customTypeDefinitions.find((item) => item.id === selectedCustomTemplate);
    if (!template) return;
    if (
      form.customType.trim() &&
      form.customType.trim() !== template.name &&
      !window.confirm(
        `Change this entry’s custom type to “${template.name}”? Existing details and values will be kept.`,
      )
    )
      return;
    setEditorState((current) => {
      const result = suggestDetails(current.form.fields, template.fields);
      if (result.status === 'limit')
        return {
          ...current,
          templateMessage: `This template needs ${result.needed} open detail slots, but only ${result.available} remain. Nothing was changed.`,
        };
      return {
        ...current,
        form: {
          ...current.form,
          customType: template.name,
          fields: result.status === 'added' ? result.fields : current.form.fields,
        },
        templateMessage:
          result.status === 'added'
            ? `Applied ${template.name} and added ${result.count} ${result.count === 1 ? 'detail' : 'details'}. Existing values were kept.`
            : `Applied ${template.name}; existing details and values were kept.`,
      };
    });
  }

  function persistDraft(force = false, updateStatus = true): DraftCleanup | undefined {
    // A pending image is not in the form yet. Keep saving unrelated edits and
    // the previous cover while it is processed; the optimized cover will be
    // included by the next autosave after processing completes.
    if (candidate || (!formDirty && !force)) return undefined;
    const result = writeDraft(key, lastDraft.current, {
      scope: draftScope,
      entryId,
      baseUpdatedAt: entry?.updatedAt ?? null,
      form,
      tags,
      aliases,
    });
    if (result.status === 'saved') {
      lastDraft.current = result.cleanup.raw;
      if (updateStatus) setDraftStatus('saved');
      return result.cleanup;
    }
    if (updateStatus) setDraftStatus(result.status);
    return undefined;
  }

  async function copyEditorDraftToCloud() {
    if (!cloudUser || cloudDraftBusy || cloud.busy || imageLoading || candidate) return;
    const parsed = draftSchema.safeParse({
      version: 1,
      scope: draftScope,
      entryId,
      baseUpdatedAt: entry?.updatedAt ?? null,
      form,
      tags,
      aliases,
      savedAt: new Date().toISOString(),
    });
    if (!parsed.success) {
      setCloudDraftMessage({
        error: true,
        text: 'Check the draft field lengths before making a cloud recovery copy.',
      });
      return;
    }
    if (
      !window.confirm(
        `Copy the current editor draft to the private cloud account ${cloud.session?.user.email || cloudUser}? Its full notes, details and cover will be stored until you delete this separate recovery copy. Later edits will not update it automatically.`,
      )
    )
      return;
    if (!cloudDraftMounted.current || cloudUserRef.current !== cloudUser) return;
    const request = cloudDraftGeneration.current;
    const isCurrent = () =>
      cloudDraftMounted.current &&
      cloudUserRef.current === cloudUser &&
      cloudDraftGeneration.current === request;
    setCloudDraftBusy(true);
    setCloudDraftMessage(null);
    try {
      await saveCloudDraft(cloudUser, parsed.data);
      if (isCurrent())
        setCloudDraftMessage({
          error: false,
          text: 'Cloud recovery copy saved. Later edits are not included; manage copies in Settings.',
        });
    } catch (reason) {
      if (isCurrent())
        setCloudDraftMessage({
          error: true,
          text: reason instanceof Error ? reason.message : 'Could not save the cloud recovery copy.',
        });
    } finally {
      if (isCurrent()) setCloudDraftBusy(false);
    }
  }

  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    persistDraft(false, false);
  };
  useEffect(() => {
    const flush = () => flushRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  useEffect(() => {
    if (!dirty && !candidate && lastDraft.current !== null) {
      if (removeDraft(key, lastDraft.current)) {
        lastDraft.current = null;
        setDraftStatus('idle');
      } else {
        setDraftStatus('conflict');
      }
      return;
    }
    if (!formDirty || candidate) return;
    setDraftStatus('waiting');
    const timer = window.setTimeout(() => persistDraft(), 800);
    return () => window.clearTimeout(timer);
  }, [form, tags, aliases, candidate, imageLoading, dirty, formDirty, key, draftScope]);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError('Give this entry a name before saving.');
      return;
    }
    const cleanedTags = [
      ...new Set(
        tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ];
    if (cleanedTags.length > 20 || cleanedTags.some((tag) => tag.length > 40)) {
      setError('Use up to 20 tags, each 40 characters or fewer.');
      return;
    }
    const cleanedAliases = [
      ...new Set(
        aliases
          .split(',')
          .map((alias) => alias.trim())
          .filter(Boolean),
      ),
    ];
    if (cleanedAliases.length > 20 || cleanedAliases.some((alias) => alias.length > 80)) {
      setError('Use up to 20 aliases, each 80 characters or fewer.');
      return;
    }
    const cleanedFields = form.fields
      .filter((field) => field.label.trim() || field.value.trim())
      .map((field) => ({ label: field.label.trim(), value: field.value }));
    if (cleanedFields.some((field) => !field.label)) {
      setError('Give each structured detail a name.');
      return;
    }
    const parsed = snapshotSchema.safeParse({
      ...form,
      title: form.title.trim(),
      tags: cleanedTags,
      aliases: cleanedAliases,
      fields: cleanedFields,
    });
    if (!parsed.success) {
      setError('Check the entry fields and enter a finite timeline number.');
      return;
    }
    if (imageLoading) {
      setError('Please wait for the image to finish loading.');
      return;
    }
    // Write the latest form before committing. The parent removes this exact
    // draft only after the corresponding entry reaches durable browser storage.
    const cleanup = persistDraft(true);
    const cleanups = [
      ...(retireRecovered && recovered?.cleanup ? [recovered.cleanup] : []),
      ...(cleanup ? [cleanup] : []),
    ];
    const saveError = onSave(parsed.data, cleanups);
    if (saveError) setError(saveError);
  }
  function replaceBodySelection(
    replacement: string,
    selectStart: number,
    selectEnd: number,
    range?: { start: number; end: number },
  ) {
    const area = bodyRef.current;
    if (!area) return;
    const start = range?.start ?? area.selectionStart;
    const end = range?.end ?? area.selectionEnd;
    const next = `${form.body.slice(0, start)}${replacement}${form.body.slice(end)}`;
    if (next.length > notesLimit) {
      setError(notesLimitError);
      area.focus();
      return;
    }
    setError((current) => (current === notesLimitError ? '' : current));
    update('body', next);
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(start + selectStart, start + selectEnd);
    });
  }
  function formatBody(prefix: string, suffix = '', placeholder = 'text') {
    const area = bodyRef.current;
    if (!area) return;
    const selection = form.body.slice(area.selectionStart, area.selectionEnd) || placeholder;
    replaceBodySelection(`${prefix}${selection}${suffix}`, prefix.length, prefix.length + selection.length);
  }
  function insertTable() {
    const area = bodyRef.current;
    if (!area) return;
    // Insert after a selection rather than replacing and losing the selected notes.
    const position = area.selectionEnd;
    const before = form.body.slice(0, position);
    const after = form.body.slice(position);
    const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trail = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const template = '| Heading | Heading |\n| --- | --- |\n| Cell | Cell |';
    replaceBodySelection(`${lead}${template}${trail}`, lead.length + 2, lead.length + 9, {
      start: position,
      end: position,
    });
  }
  function insertMarkdownBlock(kind: 'NOTE' | 'SPOILER') {
    const area = bodyRef.current;
    if (!area) return;
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const before = form.body.slice(0, start);
    const after = form.body.slice(end);
    const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const trail = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const selected =
      form.body.slice(start, end) || (kind === 'NOTE' ? 'Write a note here.' : 'Write a spoiler here.');
    const content = selected.replace(/\n/g, '\n> ');
    const header = `> [!${kind}]\n> `;
    const selectionStart = lead.length + header.length;
    replaceBodySelection(
      `${lead}${header}${content}${trail}`,
      selectionStart,
      selectionStart + content.length,
      {
        start,
        end,
      },
    );
  }
  async function upload(file?: File) {
    if (!file) return;
    const task = ++imageTask.current;
    const isCurrent = () => imageTask.current === task;
    setImageLoading(true);
    setError('');
    try {
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
        throw new Error('Choose a PNG, JPEG, WebP, or GIF image.');
      }
      if (file.size > MAX_IMAGE_INPUT_BYTES) {
        throw new Error('Choose an image of 10 MB or less.');
      }
      const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      if (!isCurrent()) return;
      const mime = imageMimeFromHeader(header);
      if (!mime || mime !== file.type) {
        throw new Error('The file contents do not match its declared image type.');
      }
      if (file.size <= MAX_STORED_IMAGE_BYTES) {
        const dataUrl = await readImageDataUrl(file);
        if (!isCurrent()) return;
        update('image', dataUrl);
        setImageNotice('Image ready. Save the entry to keep it.');
      } else {
        const dimensions = await inspectLargeImage(file, mime);
        if (!isCurrent()) return;
        if (
          !window.confirm(
            'This image will be resized and converted to WebP or PNG on this device. Quality and metadata may change, and any animation becomes a still image. Your original file will not be modified. Continue?',
          )
        ) {
          setImageNotice('Image unchanged.');
          return;
        }
        const optimized = await optimizeCoverImage(file, dimensions);
        if (!isCurrent()) return;
        update('image', optimized.dataUrl);
        setImageNotice(
          `Optimized locally to ${Math.ceil(optimized.size / 1000)} KB (${optimized.width} × ${optimized.height}). Save the entry to keep it.`,
        );
      }
      setError('');
    } catch (reason) {
      if (isCurrent()) {
        setError(reason instanceof Error ? reason.message : 'Could not read that image. Please try again.');
      }
    } finally {
      if (isCurrent()) setImageLoading(false);
    }
  }
  return (
    <Modal
      title={entry ? 'Edit entry' : 'Create an entry'}
      eyebrow="THE CODEX"
      onClose={guardedClose}
      assistantText="Ask AI about draft"
      assistantLabel="Ask AI about draft — current editor"
      assistantContext={() => ({
        kind: 'draft',
        label: 'Current editor excerpt (may include unsaved changes)',
        excerpt: assistantEntryExcerpt(form),
      })}
      wide
    >
      {candidate && (
        <div className="draft-recovery">
          <p>
            {candidate.value
              ? `An unsaved draft from ${new Date(candidate.value.savedAt).toLocaleString()} is available on this device.`
              : 'A saved draft could not be read. Download it before discarding it if you may need to recover its contents.'}
          </p>
          {candidate.value && candidate.value.baseUpdatedAt !== (entry?.updatedAt ?? null) && (
            <p>
              The saved entry has changed since this draft. Restoring only fills the editor; review it before
              saving.
            </p>
          )}
          <div className="settings-actions">
            {candidate.value ? (
              <button
                type="button"
                className="button button-subtle"
                onClick={() => {
                  const saved = candidate.value;
                  if (!saved) return;
                  // Do not let a previous in-flight upload overwrite the
                  // recovered draft after the user chooses to restore it.
                  imageTask.current += 1;
                  setImageLoading(false);
                  setImageNotice('');
                  setError('');
                  setEditorState({ form: saved.form, detailMessage: '', templateMessage: '' });
                  setTags(saved.tags);
                  setAliases(saved.aliases);
                  setRetireRecovered(false);
                  setCandidate(null);
                  setDraftStatus('saved');
                }}
              >
                Restore saved draft
              </button>
            ) : (
              <button
                type="button"
                className="button button-subtle"
                onClick={() => {
                  const url = URL.createObjectURL(new Blob([candidate.raw], { type: 'text/plain' }));
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = 'mythos-draft-recovery.txt';
                  link.click();
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                Download draft recovery
              </button>
            )}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (!window.confirm('Permanently discard this saved browser draft?')) return;
                if (!removeDraft(key, candidate.raw)) {
                  setCandidateError(
                    'This draft changed in another tab or browser storage is unavailable. Close the editor and reopen it to review the current draft.',
                  );
                  return;
                }
                lastDraft.current = null;
                setCandidate(null);
                setCandidateError('');
                setDraftStatus('idle');
              }}
            >
              Discard saved draft
            </button>
          </div>
          {candidateError && (
            <p className="form-error" role="alert">
              {candidateError}
            </p>
          )}
        </div>
      )}
      <form onSubmit={submit} className="editor-form" inert={!!candidate || undefined}>
        <p className="modal-intro">
          {entry
            ? 'Every detail has a place in your story.'
            : 'Give an idea a home in your universe. You can always add more later.'}
        </p>
        <div className="form-grid">
          <label className="field field-wide">
            <span>
              Entry name <b>*</b>
            </span>
            <input
              autoFocus
              maxLength={120}
              value={form.title}
              onChange={(e) => update('title', e.target.value)}
              placeholder="e.g. The city beneath the stars"
            />
          </label>
          <label className="field">
            <span>Entry type</span>
            <select
              value={form.type}
              onChange={(e) => {
                update('type', e.target.value as EntryType);
                setDetailMessage('');
              }}
            >
              {entryTypes.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Canon status</span>
            <select
              value={form.status}
              onChange={(e) => update('status', e.target.value as EntrySnapshot['status'])}
            >
              {canonStatuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          {form.type === 'Custom' && (
            <>
              <label className="field field-wide">
                <span>
                  Custom type name <small>optional</small>
                </span>
                <input
                  maxLength={60}
                  list={customTypesId}
                  value={form.customType}
                  onChange={(e) => update('customType', e.target.value)}
                  placeholder="e.g. Deity, vehicle, or bloodline"
                />
                <datalist id={customTypesId}>
                  {reusableCustomTypes.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
              {customTypeDefinitions.length > 0 && (
                <div className="field field-wide custom-type-apply">
                  <label className="field">
                    <span>Custom type template</span>
                    <select
                      value={selectedCustomTemplate}
                      onChange={(event) => {
                        setSelectedCustomTemplate(event.target.value);
                        setEditorState((current) => ({ ...current, templateMessage: '' }));
                      }}
                    >
                      <option value="">Choose a template</option>
                      {customTypeDefinitions.map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button button-subtle"
                    disabled={!selectedCustomTemplate}
                    onClick={applyCustomTemplate}
                  >
                    Apply template
                  </button>
                  <small>
                    Copies the type name and missing blank details; existing values are never replaced.
                  </small>
                  <p className="detail-template-status" role="status">
                    {templateMessage}
                  </p>
                </div>
              )}
            </>
          )}
          <label className="field field-wide">
            <span>
              Aliases <small>separated by commas</small>
            </span>
            <input
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              placeholder="Alternate names and titles"
            />
          </label>
          <label className="field field-wide">
            <span>Short description</span>
            <input
              maxLength={500}
              value={form.summary}
              onChange={(e) => update('summary', e.target.value)}
              placeholder="A sentence to remember it by"
            />
          </label>
          {form.type === 'Event' && (
            <>
              <label className="field">
                <span>Fictional date</span>
                <input
                  maxLength={120}
                  value={form.eventDate}
                  onChange={(e) => update('eventDate', e.target.value)}
                  placeholder="e.g. 842 of the Third Age"
                />
              </label>
              <label className="field">
                <span>
                  Timeline order <small>(optional number)</small>
                </span>
                <input
                  type="number"
                  value={form.eventOrder ?? ''}
                  onChange={(e) =>
                    update('eventOrder', e.target.value === '' ? null : Number(e.target.value))
                  }
                  placeholder="e.g. 842"
                />
              </label>
              <label className="field">
                <span>Date precision</span>
                <select
                  value={form.datePrecision}
                  onChange={(e) => update('datePrecision', e.target.value as EntrySnapshot['datePrecision'])}
                >
                  {datePrecisions.map((precision) => (
                    <option key={precision}>{precision}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>
                  End date <small>optional</small>
                </span>
                <input
                  maxLength={120}
                  value={form.eventEndDate}
                  onChange={(e) => update('eventEndDate', e.target.value)}
                  placeholder="For a range or ongoing event"
                />
              </label>
              <label className="field">
                <span>
                  Era <small>optional</small>
                </span>
                <input
                  maxLength={120}
                  value={form.eventEra}
                  onChange={(e) => update('eventEra', e.target.value)}
                  placeholder="e.g. Third Age"
                />
              </label>
              <label className="field">
                <span>
                  Calendar <small>optional</small>
                </span>
                <input
                  maxLength={120}
                  value={form.eventCalendar}
                  onChange={(e) => update('eventCalendar', e.target.value)}
                  placeholder="e.g. Royal Calendar"
                />
              </label>
            </>
          )}
          <div className="field field-wide">
            <label htmlFor="entry-body">
              Story & notes <small>Markdown supported</small>
            </label>
            <div className="editor-toolbar" role="toolbar" aria-label="Text formatting">
              <button type="button" onClick={() => formatBody('**', '**')} aria-label="Bold">
                <Bold size={15} />
              </button>
              <button type="button" onClick={() => formatBody('*', '*')} aria-label="Italic">
                <Italic size={15} />
              </button>
              <button type="button" onClick={() => formatBody('## ', '', 'Heading')} aria-label="Heading">
                <Heading2 size={16} />
              </button>
              <button type="button" onClick={() => formatBody('- ', '', 'List item')} aria-label="List item">
                <List size={16} />
              </button>
              <button
                type="button"
                onClick={insertTable}
                aria-label="Insert Markdown table"
                title="Insert table"
              >
                <Table2 size={16} />
              </button>
              <button
                type="button"
                onClick={() => insertMarkdownBlock('NOTE')}
                aria-label="Insert note callout"
                title="Insert note callout"
              >
                <MessageSquareText size={16} />
              </button>
              <button
                type="button"
                onClick={() => insertMarkdownBlock('SPOILER')}
                aria-label="Insert spoiler section"
                title="Insert spoiler section"
              >
                <EyeOff size={16} />
              </button>
              <span>MARKDOWN</span>
            </div>
            {entries.some((item) => !item.archivedAt && item.id !== entry?.id) && (
              <div className="entry-link-picker">
                <label htmlFor="insert-entry-link">Insert entry mention</label>
                <select
                  id="insert-entry-link"
                  value={linkTarget}
                  onChange={(event) => setLinkTarget(event.target.value)}
                >
                  <option value="">Choose an entry…</option>
                  {entries
                    .filter((item) => !item.archivedAt && item.id !== entry?.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title} · {displayType(item)}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className="button button-subtle"
                  disabled={!linkTarget}
                  onClick={() => {
                    const target = entries.find((item) => item.id === linkTarget);
                    if (!target) return;
                    const mention = `[${target.title.replace(/[\[\]]/g, '')}](#entry:${encodeURIComponent(target.id)})`;
                    replaceBodySelection(mention, mention.length, mention.length);
                  }}
                >
                  Insert
                </button>
              </div>
            )}
            <textarea
              id="entry-body"
              ref={bodyRef}
              rows={6}
              maxLength={notesLimit}
              value={form.body}
              onChange={(e) => {
                update('body', e.target.value);
                if (error === notesLimitError) setError('');
              }}
              placeholder="What should your future self know about this?"
            />
            <p className="markdown-block-help">
              Callout and spoiler buttons wrap selected text. Spoilers only hide text visually; shared entries
              and exports still include it.
            </p>
            <details className="markdown-format-help">
              <summary>Callout and spoiler syntax</summary>
              <p>
                Put <code>&gt; [!NOTE]</code> on its own line, then start each content line with{' '}
                <code>&gt;</code>. Replace NOTE with TIP, IMPORTANT, WARNING, CAUTION, or SPOILER as needed.
              </p>
            </details>
            <details className="notes-preview" onToggle={(event) => setPreviewOpen(event.currentTarget.open)}>
              <summary>Preview notes</summary>
              {previewOpen && (
                <>
                  <p className="notes-preview-help">
                    Updates as you type. Links are inactive in this preview, and embedded images are omitted.
                    Save the entry to keep your changes.
                  </p>
                  <div
                    className="detail-body notes-preview-body"
                    role="region"
                    aria-label="Notes preview"
                    tabIndex={0}
                  >
                    {form.body ? (
                      <MarkdownNotes body={form.body} entries={entries} />
                    ) : (
                      <p>Nothing to preview yet.</p>
                    )}
                  </div>
                </>
              )}
            </details>
          </div>
          <details className="structured-fields field-wide">
            <summary>
              Structured details <small>optional · {form.fields.length} fields</small>
            </summary>
            <p>
              Add your own fields or choose optional prompts for this type. Entries can have up to{' '}
              {DETAIL_FIELD_LIMIT} details.
            </p>
            {form.fields.map((field, index) => (
              <div className="structured-field-row" key={index}>
                <label className="field">
                  <span>Detail {index + 1} name</span>
                  <input
                    aria-label={`Detail ${index + 1} name`}
                    maxLength={60}
                    value={field.label}
                    onChange={(event) =>
                      update(
                        'fields',
                        form.fields.map((item, position) =>
                          position === index ? { ...item, label: event.target.value } : item,
                        ),
                      )
                    }
                    placeholder="e.g. Origin"
                  />
                </label>
                <label className="field">
                  <span>Detail {index + 1} value</span>
                  <textarea
                    aria-label={`Detail ${index + 1} value`}
                    rows={2}
                    maxLength={2000}
                    value={field.value}
                    onChange={(event) =>
                      update(
                        'fields',
                        form.fields.map((item, position) =>
                          position === index ? { ...item, value: event.target.value } : item,
                        ),
                      )
                    }
                    placeholder="Add a detail"
                  />
                </label>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`Remove detail ${index + 1}`}
                  onClick={() =>
                    update(
                      'fields',
                      form.fields.filter((_, position) => position !== index),
                    )
                  }
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            <div className="structured-actions">
              <button
                type="button"
                className="button button-subtle"
                disabled={form.fields.length >= DETAIL_FIELD_LIMIT}
                onClick={() => {
                  setDetailMessage('');
                  update('fields', [...form.fields, { label: '', value: '' }]);
                }}
              >
                <Plus size={15} /> Add detail
              </button>
              {fieldTemplates[form.type].length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => addSuggestedDetails(fieldTemplates[form.type])}
                >
                  Use suggested fields
                </button>
              )}
              {reusableCustomFields.length > 0 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => addSuggestedDetails(reusableCustomFields)}
                >
                  Use fields from other {form.customType.trim()} entries
                </button>
              )}
            </div>
            <p className="detail-template-status" role="status">
              {detailMessage}
            </p>
            {detailTemplateGroups[form.type].length > 0 && (
              <div className="detail-template-library">
                <h3>Explore {form.type.toLowerCase()} detail groups</h3>
                <p>
                  Choose individual prompts or add a whole group. Prompts become ordinary text details; use
                  connections to link entries. Existing names and values are never replaced.
                </p>
                <div className="detail-template-groups">
                  {detailTemplateGroups[form.type].map((group) => (
                    <details className="detail-template-group" key={`${form.type}-${group.name}`}>
                      <summary>{group.name}</summary>
                      <ul className="detail-template-prompts" aria-label={`${group.name} prompts`}>
                        {group.labels.map((label) => {
                          const present = existingDetailNames.has(label.toLocaleLowerCase());
                          return (
                            <li key={label}>
                              <button
                                type="button"
                                className="detail-template-prompt"
                                onClick={() => addSuggestedDetails([label])}
                              >
                                {present ? 'Present: ' : 'Add: '}
                                {label}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      <button
                        type="button"
                        className="button button-subtle"
                        onClick={() => addSuggestedDetails(group.labels)}
                      >
                        Add {group.name} details
                      </button>
                    </details>
                  ))}
                </div>
              </div>
            )}
          </details>
          <label className="field field-wide">
            <span>
              Tags <small>separated by commas</small>
            </span>
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="e.g. ancient magic, main cast"
            />
          </label>
          <div className="field field-wide">
            <span>
              Cover image <small>optional · up to 10 MB</small>
            </span>
            <p className="image-upload-note">
              Images over 1 MB are optimized on this device. They become still WebP or PNG images, so
              animation and some quality or metadata may be lost. Your original file is unchanged.
            </p>
            <div className="upload-row">
              <button
                type="button"
                className="button button-subtle"
                disabled={imageLoading}
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus size={16} />{' '}
                {imageLoading ? 'Loading image…' : form.image ? 'Change image' : 'Choose an image'}
              </button>
              {form.image && (
                <button
                  type="button"
                  className="text-button"
                  disabled={imageLoading}
                  onClick={() => {
                    update('image', '');
                    setImageNotice('');
                  }}
                >
                  Remove image
                </button>
              )}
              <input
                ref={fileRef}
                className="sr-only"
                type="file"
                tabIndex={-1}
                accept="image/png,image/jpeg,image/webp,image/gif"
                aria-label="Upload cover image"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void upload(file);
                }}
              />
            </div>
            {form.image && (
              <img className="image-upload-preview" src={form.image} alt="Selected cover preview" />
            )}
            {imageNotice && (
              <p className="image-upload-note" role="status">
                {imageNotice}
              </p>
            )}
          </div>
        </div>
        {dirty && !candidate && draftStatus !== 'idle' && (
          <p
            className={
              draftStatus === 'conflict' || draftStatus === 'unavailable'
                ? 'form-error draft-status'
                : 'draft-status'
            }
            role={draftStatus === 'conflict' || draftStatus === 'unavailable' ? 'alert' : 'status'}
          >
            {draftStatus === 'waiting'
              ? 'Saving a local draft…'
              : draftStatus === 'saved'
                ? 'Draft saved on this device. Use Save to commit it to the archive.'
                : draftStatus === 'conflict'
                  ? 'Another tab changed this draft. Your current editor is not being autosaved; copy your text before leaving.'
                  : 'Could not save the draft to this browser. Keep the editor open and copy your text before leaving.'}
          </p>
        )}
        {cloudUser && (
          <div className="editor-cloud-draft">
            <button
              type="button"
              className="button button-subtle"
              disabled={cloudDraftBusy || cloud.busy || imageLoading}
              onClick={() => void copyEditorDraftToCloud()}
            >
              <CloudUpload size={15} />{' '}
              {cloudDraftBusy ? 'Copying recovery draft…' : 'Copy editor draft to cloud'}
            </button>
            <p className="cloud-note">
              Optional recovery copy of the current form, not automatic sync or an archive save.
            </p>
            {cloudDraftMessage && (
              <p
                className={cloudDraftMessage.error ? 'form-error' : 'cloud-note'}
                role={cloudDraftMessage.error ? 'alert' : 'status'}
              >
                {cloudDraftMessage.text}
              </p>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button className="button button-gold" type="submit" disabled={imageLoading}>
            <Check size={16} /> {imageLoading ? 'Loading image…' : entry ? 'Save changes' : 'Create entry'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function SearchDialog({
  workspace,
  recentSearches,
  onRememberSearch,
  onClearRecent,
  onClose,
  onOpenEntry,
}: {
  workspace: Workspace;
  recentSearches: string[];
  onRememberSearch: (query: string) => void;
  onClearRecent: () => void;
  onClose: () => void;
  onOpenEntry: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<GlobalSearchSort>('Recently updated');
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The native dialog opens after React mounts its children. Focus once it is visible.
    const frame = window.requestAnimationFrame(() => searchInput.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const matches = sortGlobalSearchResults(
    searchEntries(workspace.entries, workspace.relationships, query),
    query,
    sort,
  );
  const results = matches.slice(0, 12);
  const closeSearch = () => {
    onRememberSearch(query);
    onClose();
  };
  return (
    <Modal title="Search your archive" eyebrow="FIND A THREAD" onClose={closeSearch}>
      <div className="search-dialog-body">
        <div className="search-field-large">
          <Search size={19} />
          <input
            ref={searchInput}
            value={query}
            maxLength={500}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search names, notes, tags, or connections…"
            aria-label="Search archive"
          />
          <kbd>ESC</kbd>
        </div>
        {!query.trim() && recentSearches.length > 0 && (
          <section className="recent-searches" aria-labelledby="recent-searches-heading">
            <div className="recent-searches-heading">
              <h3 id="recent-searches-heading">Recent searches</h3>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  onClearRecent();
                  searchInput.current?.focus();
                }}
              >
                Clear recent searches
              </button>
            </div>
            <p>Only in this tab while this archive is open; cleared on reload or account change.</p>
            <div className="recent-search-list">
              {recentSearches.map((term) => (
                <button
                  type="button"
                  key={term.toLocaleLowerCase()}
                  onClick={() => {
                    setQuery(term);
                    searchInput.current?.focus();
                  }}
                >
                  {term}
                </button>
              ))}
            </div>
          </section>
        )}
        <div className="global-search-sort">
          <label className="field">
            <span>Sort search results</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as GlobalSearchSort)}>
              {globalSearchSorts.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          {sort === 'Relevance' && (
            <p>
              Title and alias matches rank first, followed by tags, summaries and details. Ties use recent
              edits.
            </p>
          )}
        </div>
        <p className="result-label" role="status">
          {query.trim()
            ? `${matches.length} ${matches.length === 1 ? 'RESULT' : 'RESULTS'}${matches.length > 12 ? ' · SHOWING FIRST 12' : ''}`
            : sort === 'Recently updated' || sort === 'Relevance'
              ? 'RECENTLY UPDATED'
              : `ALL ENTRIES${matches.length > 12 ? ' · SHOWING FIRST 12' : ''}`}
        </p>
        <div className="search-results">
          {results.map((entry) => (
            <button
              key={entry.id}
              onClick={() => {
                onRememberSearch(query);
                onOpenEntry(entry.id);
              }}
              className="search-result"
            >
              <div className="search-result-thumb">
                <EntryImage entry={entry} />
              </div>
              <span>
                <strong>{entry.title}</strong>
                <small>
                  {entry.type} · {entry.status}
                </small>
              </span>
              <ArrowRight size={16} />
            </button>
          ))}
          {!results.length && <p className="empty-inline">No entries found. Try a different name or tag.</p>}
        </div>
      </div>
    </Modal>
  );
}

export function EntryDetail({
  entry,
  entries,
  relationships,
  onClose,
  onEdit,
  onCompleteWithAi,
  aiBlocked,
  onFavorite,
  onArchive,
  onOpenEntry,
  onConnect,
  onEditRelationship,
  onRemoveRelationship,
  onRestoreRevision,
}: {
  entry: Entry;
  entries: Entry[];
  relationships: Relationship[];
  onClose: () => void;
  onEdit: () => void;
  onCompleteWithAi: () => void;
  aiBlocked: boolean;
  onFavorite: () => void;
  onArchive: () => void;
  onOpenEntry: (id: string) => void;
  onConnect: () => void;
  onEditRelationship: (id: string) => void;
  onRemoveRelationship: (id: string) => void;
  onRestoreRevision: (revisionId: string) => void;
}) {
  const [tab, setTab] = useState<'overview' | 'history'>('overview');
  const tabId = useId();
  const overviewTab = useRef<HTMLButtonElement>(null);
  const historyTab = useRef<HTMLButtonElement>(null);
  const links = relationships.filter((link) => link.sourceId === entry.id || link.targetId === entry.id);
  const populatedFields = entry.fields.filter((field) => field.value.trim());
  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 'overview'
        : event.key === 'End'
          ? 'history'
          : tab === 'overview'
            ? 'history'
            : 'overview';
    setTab(next);
    (next === 'overview' ? overviewTab : historyTab).current?.focus();
  }
  return (
    <Modal
      title={entry.title}
      eyebrow={`${displayType(entry).toUpperCase()} · ${entry.archivedAt ? 'ARCHIVED' : 'CODEX ENTRY'}`}
      onClose={onClose}
      assistantText="Ask AI about entry"
      assistantLabel="Ask AI about entry — selected entry"
      assistantContext={() => ({
        kind: 'entry',
        label: 'Selected entry',
        excerpt: assistantEntryExcerpt(entry),
      })}
      drawer
    >
      <div className={`detail-scroll ${entry.image ? 'has-cover' : ''}`}>
        {entry.image && (
          <div className="detail-cover">
            <EntryImage entry={entry} />
          </div>
        )}
        <div className="detail-content">
          <div className="detail-meta">
            <Status status={entry.status} />
            <span>Edited {formatRelative(entry.updatedAt)}</span>
            <button
              className={`icon-button detail-favorite ${entry.favorite ? 'is-favorite' : ''}`}
              onClick={onFavorite}
              aria-label={entry.favorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-pressed={entry.favorite}
            >
              <Heart size={17} fill={entry.favorite ? 'currentColor' : 'none'} />
            </button>
          </div>
          <p className="detail-summary">{entry.summary || 'A story waiting to be written.'}</p>
          <div className="detail-actions">
            <button className="button button-gold" onClick={onEdit}>
              Edit entry
            </button>
            <button
              className="button button-subtle"
              onClick={onCompleteWithAi}
              disabled={!!entry.archivedAt || aiBlocked}
            >
              <Sparkles size={15} /> Complete with AI
            </button>
            <button className="button button-subtle" onClick={onConnect} disabled={!!entry.archivedAt}>
              <Link2 size={15} /> Connect
            </button>
            <EntryActionMenu
              onEdit={onEdit}
              onHistory={() => {
                setTab('history');
                historyTab.current?.focus();
              }}
            />
            <button
              className="icon-button danger-button"
              onClick={onArchive}
              title={entry.archivedAt ? 'Restore entry' : 'Archive entry'}
              aria-label={entry.archivedAt ? 'Restore entry' : 'Archive entry'}
            >
              {entry.archivedAt ? <RotateCcw size={17} /> : <Trash2 size={17} />}
            </button>
          </div>
          <div className="tabs" role="tablist" aria-label="Entry details" onKeyDown={navigateTabs}>
            <button
              ref={overviewTab}
              id={`${tabId}-overview-tab`}
              role="tab"
              aria-selected={tab === 'overview'}
              aria-controls={`${tabId}-overview-panel`}
              tabIndex={tab === 'overview' ? 0 : -1}
              onClick={() => setTab('overview')}
            >
              Overview
            </button>
            <button
              ref={historyTab}
              id={`${tabId}-history-tab`}
              role="tab"
              aria-selected={tab === 'history'}
              aria-controls={`${tabId}-history-panel`}
              tabIndex={tab === 'history' ? 0 : -1}
              onClick={() => setTab('history')}
            >
              Revision history <span>{entry.revisions.length}</span>
            </button>
          </div>
          <div
            className="detail-section"
            role="tabpanel"
            id={`${tabId}-overview-panel`}
            aria-labelledby={`${tabId}-overview-tab`}
            tabIndex={0}
            hidden={tab !== 'overview'}
          >
            {(entry.eventDate || entry.datePrecision === 'Unknown') && (
              <div className="detail-date">
                <Clock3 size={15} /> {entry.eventDate || 'Date unknown'}
                {entry.eventEndDate ? ` — ${entry.eventEndDate}` : ''}
                {entry.datePrecision !== 'Unspecified' ? ` · ${entry.datePrecision}` : ''}
                {entry.eventEra ? ` · ${entry.eventEra}` : ''}
                {entry.eventCalendar ? ` · ${entry.eventCalendar}` : ''}
              </div>
            )}
            {entry.aliases.length > 0 && (
              <p className="detail-aliases">
                <strong>Also known as</strong> {entry.aliases.join(', ')}
              </p>
            )}
            {populatedFields.length > 0 && (
              <>
                <h3>DETAILS</h3>
                <dl className="detail-fields">
                  {populatedFields.map((field, index) => (
                    <div key={`${field.label}-${index}`}>
                      <dt>{field.label}</dt>
                      <dd>{field.value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            <h3>THE STORY SO FAR</h3>
            <div className="detail-body">
              {entry.body ? (
                <MarkdownNotes body={entry.body} entries={entries} onOpenEntry={onOpenEntry} />
              ) : (
                'No notes yet. Add the details that make this entry yours.'
              )}
            </div>
            {entry.tags.length > 0 && (
              <>
                <h3>TAGS</h3>
                <div className="tag-list">
                  {entry.tags.map((tag) => (
                    <span className="tag" key={tag}>
                      {tag}
                    </span>
                  ))}
                </div>
              </>
            )}
            <div className="detail-section-heading">
              <h3>
                CONNECTIONS <span>{links.length}</span>
              </h3>
              <button className="text-button" onClick={onConnect} disabled={!!entry.archivedAt}>
                <Plus size={14} /> Add
              </button>
            </div>
            {links.length ? (
              <div className="connection-list">
                {links.map((link) => {
                  const other = entries.find(
                    (item) => item.id === (link.sourceId === entry.id ? link.targetId : link.sourceId),
                  );
                  if (!other)
                    return (
                      <div className="broken-link" key={link.id}>
                        Missing entry · {link.type}
                      </div>
                    );
                  return (
                    <div className="connection-row" key={link.id}>
                      <button className="connection-main" onClick={() => onOpenEntry(other.id)}>
                        <span className="connection-icon">
                          <TypeIcon type={other.type} />
                        </span>
                        <span>
                          <strong>
                            {other.title}
                            {other.archivedAt ? ' (archived)' : ''}
                          </strong>
                          <small>{link.sourceId === entry.id ? link.type : `${link.type} · incoming`}</small>
                        </span>
                      </button>
                      <button
                        className="icon-button edit-link"
                        onClick={() => onEditRelationship(link.id)}
                        disabled={!!entry.archivedAt}
                        title={
                          entry.archivedAt
                            ? 'Restore this entry before editing its connections'
                            : 'Edit connection'
                        }
                        aria-label={`Edit ${link.sourceId === entry.id ? 'outgoing' : 'incoming'} ${link.type} connection with ${other.title}`}
                      >
                        <PenLine size={15} />
                      </button>
                      <button
                        className="icon-button remove-link"
                        onClick={() => onRemoveRelationship(link.id)}
                        title="Remove connection"
                        aria-label={`Remove connection to ${other.title}`}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="empty-inline">Nothing connected yet. Every story starts somewhere.</p>
            )}
          </div>
          <div
            className="detail-section"
            role="tabpanel"
            id={`${tabId}-history-panel`}
            aria-labelledby={`${tabId}-history-tab`}
            tabIndex={0}
            hidden={tab !== 'history'}
          >
            <h3>PREVIOUS VERSIONS</h3>
            <p className="muted-copy">
              Each edit keeps the previous entry snapshot, up to 40 versions. Restoring saves the current
              version to history.
            </p>
            {entry.revisions.length ? (
              <>
                <RevisionWorkbench key={`${entry.updatedAt}:${entry.revisions[0].id}`} entry={entry} />
                {new Set(entry.revisions.map((revision) => revision.id)).size !== entry.revisions.length && (
                  <p className="muted-copy" role="note">
                    Some imported versions have duplicate IDs. They can be compared, but their restore buttons
                    are disabled to avoid restoring the wrong version.
                  </p>
                )}
                <div className="revision-list">
                  {entry.revisions.map((revision, index) => (
                    <div key={`${revision.id}-${index}`} className="revision-item">
                      <div className="revision-row">
                        <span>
                          <strong>{revision.snapshot.title}</strong>
                          <small>
                            {new Date(revision.savedAt).toLocaleString()} · {revision.snapshot.status}
                          </small>
                        </span>
                        <button
                          className="text-button"
                          disabled={entry.revisions.filter((item) => item.id === revision.id).length !== 1}
                          onClick={() => onRestoreRevision(revision.id)}
                        >
                          Restore
                        </button>
                      </div>
                      <CompareWithCurrent before={revision.snapshot} entry={entry} />
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="empty-inline">No earlier versions yet. Edit this entry to create one.</p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function ConnectDialog({
  source,
  entries,
  onClose,
  onSave,
}: {
  source: Entry;
  entries: Entry[];
  onClose: () => void;
  onSave: (targetId: string, type: string) => string | null;
}) {
  const available = entries.filter((entry) => !entry.archivedAt && entry.id !== source.id);
  const [target, setTarget] = useState(available[0]?.id ?? '');
  const [type, setType] = useState('connected to');
  const [error, setError] = useState('');
  return (
    <Modal title="Connect an entry" eyebrow="EVERY STORY IS CONNECTED" onClose={onClose}>
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          const saveError = onSave(target, type);
          if (saveError) setError(saveError);
        }}
      >
        <p className="modal-intro">
          Create a meaningful link from <strong>{source.title}</strong> to another entry.
        </p>
        {available.length ? (
          <>
            <label className="field">
              <span>Relationship</span>
              <input
                autoFocus
                maxLength={60}
                value={type}
                onChange={(event) => setType(event.target.value)}
                placeholder="e.g. member of, guardian of"
              />
            </label>
            <label className="field">
              <span>Connected entry</span>
              <select value={target} onChange={(event) => setTarget(event.target.value)}>
                {available.map((entry) => (
                  <option value={entry.id} key={entry.id}>
                    {entry.title} · {entry.type}
                  </option>
                ))}
              </select>
            </label>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="button button-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="button button-gold">
                <Link2 size={16} /> Add connection
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="empty-inline">Create another entry before making a connection.</p>
            <div className="modal-actions">
              <button type="button" className="button button-ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}

export function EditConnectionDialog({
  anchor,
  relationship,
  entries,
  onClose,
  onSave,
}: {
  anchor: Entry;
  relationship: Relationship;
  entries: Entry[];
  onClose: () => void;
  onSave: (sourceId: string, targetId: string, type: string) => string | null;
}) {
  const originalOther = relationship.sourceId === anchor.id ? relationship.targetId : relationship.sourceId;
  const [otherId, setOtherId] = useState(originalOther);
  const [type, setType] = useState(relationship.type);
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>(
    relationship.sourceId === anchor.id ? 'outgoing' : 'incoming',
  );
  const [error, setError] = useState('');
  const typeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The native modal opens after its children mount; focus the field only
    // after showModal has completed rather than relying on early autoFocus.
    const frame = requestAnimationFrame(() => typeInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const initial = useRef(JSON.stringify({ otherId, type, direction }));
  const guardedClose = useGuardedClose(
    initial.current !== JSON.stringify({ otherId, type, direction }),
    onClose,
  );
  const available = entries.filter(
    (entry) => entry.id !== anchor.id && (!entry.archivedAt || entry.id === originalOther),
  );
  const originalArchived = entries.find((entry) => entry.id === originalOther)?.archivedAt;
  return (
    <Modal title="Edit connection" eyebrow="EVERY STORY IS CONNECTED" onClose={guardedClose}>
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          const sourceId = direction === 'outgoing' ? anchor.id : otherId;
          const targetId = direction === 'outgoing' ? otherId : anchor.id;
          const saveError = onSave(sourceId, targetId, type);
          if (saveError) setError(saveError);
        }}
      >
        <p className="modal-intro">
          Update the directional link involving <strong>{anchor.title}</strong>. The connection keeps its ID;
          neither entry is deleted. Entry revision history does not include connections. Export a JSON backup
          first if you may need the old link.
        </p>
        {originalArchived && (
          <p className="muted-copy" role="note">
            The original connected entry is archived. You can keep it or choose an active replacement; restore
            it before reversing this connection.
          </p>
        )}
        <label className="field">
          <span>Relationship</span>
          <input
            ref={typeInput}
            maxLength={60}
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setError('');
            }}
          />
        </label>
        <label className="field">
          <span>Connected entry</span>
          <select
            value={otherId}
            onChange={(event) => {
              setOtherId(event.target.value);
              setError('');
            }}
          >
            {available.map((entry) => (
              <option value={entry.id} key={entry.id}>
                {entry.title} · {displayType(entry)}
                {entry.archivedAt ? ' (archived)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Direction</span>
          <select
            value={direction}
            onChange={(event) => {
              setDirection(event.target.value as 'outgoing' | 'incoming');
              setError('');
            }}
          >
            <option value="outgoing">From this entry to the connected entry</option>
            <option value="incoming">From the connected entry to this entry</option>
          </select>
        </label>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button type="submit" className="button button-gold">
            Save connection
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function CollectionEditor({
  entries,
  collection,
  onClose,
  onSave,
  onDelete,
}: {
  entries: Entry[];
  collection?: Collection;
  onClose: () => void;
  onSave: (name: string, description: string, ids: string[]) => string | null;
  onDelete: () => string | null;
}) {
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [selected, setSelected] = useState<string[]>(collection?.entryIds ?? []);
  const [orderTarget, setOrderTarget] = useState(collection?.entryIds[0] ?? '');
  const [orderMessage, setOrderMessage] = useState('');
  const [error, setError] = useState('');
  const earlierRef = useRef<HTMLButtonElement>(null);
  const laterRef = useRef<HTMLButtonElement>(null);
  const orderHelpId = useId();
  const selectedSet = new Set(selected);
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  const target = selectedSet.has(orderTarget) ? orderTarget : (selected[0] ?? '');
  const position = selected.indexOf(target);
  const original = useRef(JSON.stringify({ name, description, selected }));
  const guardedClose = useGuardedClose(
    JSON.stringify({ name, description, selected }) !== original.current,
    onClose,
  );
  function moveSelected(direction: -1 | 1) {
    const nextPosition = position + direction;
    if (!target || position < 0 || nextPosition < 0 || nextPosition >= selected.length) return;
    setSelected((current) => moveCollectionEntry(current, target, direction));
    setOrderMessage(
      `${entriesById.get(target)?.title ?? 'Entry'} moved to position ${nextPosition + 1} of ${selected.length}.`,
    );
    // A newly disabled button cannot reliably retain keyboard focus.
    if (nextPosition === 0) requestAnimationFrame(() => laterRef.current?.focus());
    else if (nextPosition === selected.length - 1) requestAnimationFrame(() => earlierRef.current?.focus());
  }
  return (
    <Modal
      title={collection ? 'Edit collection' : 'Create a collection'}
      eyebrow="CURATE YOUR WORLD"
      onClose={guardedClose}
    >
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('Give your collection a name.');
            return;
          }
          const saveError = onSave(name.trim(), description, selected);
          if (saveError) setError(saveError);
        }}
      >
        <p className="modal-intro">Gather the entries that belong together.</p>
        <label className="field">
          <span>Collection name</span>
          <input
            autoFocus
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. The founding legends"
          />
        </label>
        <label className="field">
          <span>Description</span>
          <input
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What brings these stories together?"
          />
        </label>
        <div className="field">
          <span>
            Choose entries <small>{selected.length} selected</small>
          </span>
          <div className="check-list collection-picker">
            {entries
              .filter((entry) => !entry.archivedAt)
              .map((entry) => (
                <label key={entry.id}>
                  <input
                    type="checkbox"
                    checked={selectedSet.has(entry.id)}
                    onChange={() => {
                      setSelected((current) =>
                        current.includes(entry.id)
                          ? current.filter((id) => id !== entry.id)
                          : [...current, entry.id],
                      );
                      setOrderMessage('');
                    }}
                  />
                  <TypeIcon type={entry.type} size={15} />
                  <span>{entry.title}</span>
                  <small>{entry.type}</small>
                </label>
              ))}
            {!entries.some((entry) => !entry.archivedAt) && (
              <p className="empty-inline">Create an entry first, or add entries later.</p>
            )}
          </div>
        </div>
        {selected.length > 0 && (
          <div className="collection-order">
            <label className="field">
              <span>Arrange selected entries</span>
              <select
                size={Math.min(Math.max(selected.length, 2), 8)}
                aria-label="Collection entry order"
                aria-describedby={orderHelpId}
                value={target}
                onChange={(event) => {
                  setOrderTarget(event.currentTarget.value);
                  setOrderMessage('');
                }}
              >
                {selected.map((id) => {
                  const entry = entriesById.get(id);
                  return (
                    <option key={id} value={id}>
                      {entry
                        ? `${entry.title} · ${displayType(entry)}${entry.archivedAt ? ' · Archived' : ''}`
                        : 'Missing entry'}
                    </option>
                  );
                })}
              </select>
            </label>
            <p id={orderHelpId} className="collection-order-help">
              Choose an entry, then move it earlier or later. Archived members remain in the order but are
              hidden in the collection until restored; restore one before removing it from the collection.
            </p>
            <div className="collection-order-actions">
              <button
                ref={earlierRef}
                type="button"
                className="button button-subtle"
                disabled={position <= 0}
                onClick={() => moveSelected(-1)}
              >
                <ArrowUp size={14} /> Move earlier
              </button>
              <button
                ref={laterRef}
                type="button"
                className="button button-subtle"
                disabled={position < 0 || position >= selected.length - 1}
                onClick={() => moveSelected(1)}
              >
                <ArrowDown size={14} /> Move later
              </button>
            </div>
            <p className="collection-order-message" role="status" aria-live="polite">
              {orderMessage}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="modal-actions">
          {collection && (
            <button
              type="button"
              className="text-button delete-collection"
              onClick={() => {
                const deleteError = onDelete();
                if (deleteError) setError(deleteError);
              }}
            >
              Delete collection
            </button>
          )}
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button type="submit" className="button button-gold">
            <Check size={16} /> Save collection
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function UniverseEditor({
  workspace,
  onClose,
  onSave,
}: {
  workspace: Workspace;
  onClose: () => void;
  onSave: (name: string, description: string) => void;
}) {
  const [name, setName] = useState(workspace.universe.name);
  const [description, setDescription] = useState(workspace.universe.description);
  const [error, setError] = useState('');
  const original = useRef(JSON.stringify({ name, description }));
  const guardedClose = useGuardedClose(JSON.stringify({ name, description }) !== original.current, onClose);
  return (
    <Modal title="Your universe" eyebrow="THE WORLD YOU'RE BUILDING" onClose={guardedClose}>
      <form
        className="simple-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError('Your universe needs a name.');
            return;
          }
          onSave(name.trim(), description);
        }}
      >
        <p className="modal-intro">Make this world your own.</p>
        <label className="field">
          <span>Universe name</span>
          <input autoFocus maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea
            maxLength={500}
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button button-ghost" onClick={guardedClose}>
            Cancel
          </button>
          <button type="submit" className="button button-gold">
            Save universe
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ImportDialog({
  workspace,
  onClose,
  onConfirm,
}: {
  workspace: Workspace;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title="Restore this backup?" eyebrow="IMPORT ARCHIVE" onClose={onClose}>
      <div className="simple-form">
        <p className="modal-intro">
          This will replace the archive currently saved in this browser. Export your current archive first if
          you want to keep it.
        </p>
        <div className="import-summary">
          <Upload size={20} />
          <div>
            <strong>{workspace.universe.name}</strong>
            <span>
              {workspace.entries.length} entries · {workspace.relationships.length} connections ·{' '}
              {workspace.collections.length} collections · {workspace.savedViews.length} saved views
            </span>
          </div>
        </div>
        <div className="modal-actions">
          <button className="button button-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-gold" onClick={onConfirm}>
            Replace and restore
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function EmptyState({
  title,
  description,
  action,
  onAction,
}: {
  title: string;
  description: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <BookOpen size={22} />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && onAction && (
        <button className="button button-subtle" onClick={onAction}>
          <Plus size={15} /> {action}
        </button>
      )}
    </div>
  );
}
