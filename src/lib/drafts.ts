import { z } from 'zod';
import { snapshotSchema, type EntrySnapshot } from './archive';

// Local drafts are separate from the saved archive. Optional cloud recovery
// copies are explicit and separate; incomplete forms are validated before saving an entry.
const draftFormSchema = snapshotSchema.extend({
  title: z.string().max(120),
  fields: z.array(z.object({ label: z.string().max(60), value: z.string().max(2000) })).max(30),
});
export const draftSchema = z.object({
  version: z.literal(1),
  scope: z.string().min(1).max(100),
  entryId: z.string().max(200).nullable(),
  baseUpdatedAt: z.string().datetime().nullable(),
  form: draftFormSchema,
  tags: z.string().max(4000),
  aliases: z.string().max(4000),
  savedAt: z.string().datetime(),
});
export type EditorDraft = z.infer<typeof draftSchema>;
export type DraftCleanup = { key: string; raw: string };
export type StoredDraft = { key: string; raw: string; value: EditorDraft | null };
// Cloud copies do not have a local storage key and remain in the cloud until explicitly deleted.
export type RecoverableDraft = { value: EditorDraft; cleanup?: DraftCleanup };
export const DRAFT_EVENT = 'mythos:drafts-changed';

export function draftKey(scope: string, entryId: string | null): string {
  return `mythos-codex.editor-draft.v1.${JSON.stringify([scope, entryId])}`;
}

function parseStoredDraft(key: string, raw: string): StoredDraft {
  try {
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    if (parsed.success && key === draftKey(parsed.data.scope, parsed.data.entryId)) {
      return { key, raw, value: parsed.data };
    }
  } catch {
    // Preserve unreadable bytes for the explicit recovery action.
  }
  return { key, raw, value: null };
}

export function readDraft(scope: string, entryId: string | null): StoredDraft | null {
  const key = draftKey(scope, entryId);
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : parseStoredDraft(key, raw);
  } catch {
    return null;
  }
}

/** Include drafts from older local archives so replacing an archive does not hide recovery data. */
export function listDrafts(): StoredDraft[] | null {
  try {
    const drafts: StoredDraft[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith('mythos-codex.editor-draft.v1.')) continue;
      const raw = localStorage.getItem(key);
      if (raw !== null) drafts.push(parseStoredDraft(key, raw));
    }
    return drafts.sort((a, b) => (b.value?.savedAt || '').localeCompare(a.value?.savedAt || ''));
  } catch {
    return null;
  }
}

export function writeDraft(
  key: string,
  expectedRaw: string | null,
  draft: Omit<EditorDraft, 'version' | 'savedAt'> & { form: EntrySnapshot },
): { status: 'saved'; cleanup: DraftCleanup } | { status: 'conflict' | 'unavailable' } {
  try {
    const parsed = draftSchema.safeParse({ ...draft, version: 1, savedAt: new Date().toISOString() });
    if (!parsed.success) return { status: 'unavailable' };
    const raw = JSON.stringify(parsed.data);
    const current = localStorage.getItem(key);
    if (current !== expectedRaw && current !== raw) return { status: 'conflict' };
    localStorage.setItem(key, raw);
    window.dispatchEvent(new Event(DRAFT_EVENT));
    return { status: 'saved', cleanup: { key, raw } };
  } catch {
    return { status: 'unavailable' };
  }
}

/** Only remove the exact draft we observed; another tab may have newer text. */
export function removeDraft(key: string, expectedRaw: string | null): boolean {
  try {
    if (localStorage.getItem(key) !== expectedRaw) return false;
    if (expectedRaw !== null) {
      localStorage.removeItem(key);
      window.dispatchEvent(new Event(DRAFT_EVENT));
    }
    return true;
  } catch {
    return false;
  }
}
