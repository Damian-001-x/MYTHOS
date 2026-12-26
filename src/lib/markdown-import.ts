import {
  createId,
  snapshotSchema,
  workspaceLimits,
  workspaceSchema,
  type Entry,
  type EntrySnapshot,
  type EntryType,
  type Workspace,
} from './archive';

// Bound both the number of file reads and their combined memory footprint.
export const MARKDOWN_IMPORT_LIMITS = { files: 50, fileBytes: 200_000, totalBytes: 2_000_000 } as const;

export type MarkdownDocument = { title: string; body: string };
export type MarkdownReadResult = { ok: true; document: MarkdownDocument } | { ok: false; message: string };

/** Interpret a leading level-one heading as the title; do not interpret front matter or links. */
export function parseMarkdownDocument(fileName: string, contents: string): MarkdownReadResult {
  if (!/\.(?:md|markdown)$/i.test(fileName))
    return { ok: false, message: 'Only .md and .markdown files are supported.' };
  if (contents.includes('\u0000') || fileName.includes('\u0000'))
    return { ok: false, message: 'This file contains a null character and cannot be imported.' };
  const text = contents.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // Remove only blank lines after the heading, not the indentation of the
  // first content line (which can be meaningful Markdown).
  const heading = /^(?:[ \t]*\n)*[ \t]*#[ \t]+([^\n]+)(?:\n|$)/.exec(text);
  const title = (heading?.[1] ?? fileName.replace(/\.(?:md|markdown)$/i, '')).trim();
  const body = heading ? text.slice(heading[0].length).replace(/^(?:[ \t]*\n)*/, '') : text;
  if (body.length > 50_000)
    return { ok: false, message: 'Notes exceed the 50,000-character entry limit. Split this file first.' };
  // An empty or long title can be corrected in the batch preview.
  return { ok: true, document: { title, body } };
}

/** Decode strictly: never silently replace invalid UTF-8 or load a large file. */
export async function readMarkdownDocument(
  file: Pick<File, 'name' | 'size' | 'arrayBuffer'>,
): Promise<MarkdownReadResult> {
  if (!/\.(?:md|markdown)$/i.test(file.name))
    return { ok: false, message: 'Only .md and .markdown files are supported.' };
  if (file.size > MARKDOWN_IMPORT_LIMITS.fileBytes)
    return { ok: false, message: 'Markdown files must be 200 KB or smaller.' };
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { ok: false, message: 'Could not read this file.' };
  }
  if (bytes.byteLength > MARKDOWN_IMPORT_LIMITS.fileBytes)
    return { ok: false, message: 'Markdown files must be 200 KB or smaller.' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, message: 'This file is not valid UTF-8 text.' };
  }
  return parseMarkdownDocument(file.name, text);
}

export type MarkdownImportItem = MarkdownDocument & {
  index: number;
  fileName: string;
  selected: boolean;
  type: EntryType;
  customType: string;
};
export type MarkdownImportIssue = { index: number; fileName: string; message: string };
export type MarkdownDuplicatePolicy = 'skip' | 'keep';
export type MarkdownImportRow = {
  item: MarkdownImportItem;
  status: 'ready' | 'skipped' | 'unselected' | 'invalid';
  match: 'archive' | 'batch' | null;
  message: string;
  snapshot?: EntrySnapshot;
};
export type MarkdownImportPlan = {
  rows: MarkdownImportRow[];
  ready: number;
  skipped: number;
  unselected: number;
  invalid: number;
};

/** Titles are the only duplicate signal available: there are no entry slugs. */
function titleKey(value: string): string {
  return value.trim().normalize('NFKC').toLowerCase();
}

function makeSnapshot(item: MarkdownImportItem): { snapshot?: EntrySnapshot; message: string } {
  const title = item.title.trim();
  const customType = item.type === 'Custom' ? item.customType.trim() : '';
  if (!title || title.length > 120 || title.includes('\u0000'))
    return { message: 'Use an entry name of 1–120 characters without null characters.' };
  if (item.type === 'Custom' && (!customType || customType.length > 60 || customType.includes('\u0000')))
    return { message: 'Give the custom type a name of 1–60 characters without null characters.' };
  if (item.body.includes('\u0000')) return { message: 'Notes cannot contain null characters.' };
  const result = snapshotSchema.safeParse({
    title,
    type: item.type,
    customType,
    aliases: [],
    fields: [],
    summary: '',
    body: item.body,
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
  return result.success
    ? { snapshot: result.data, message: '' }
    : { message: 'This entry does not meet the archive field limits.' };
}

/** Recalculate after every selection, title or type edit. Archived entries count as matches. */
export function planMarkdownImport(
  workspace: Workspace,
  items: MarkdownImportItem[],
  duplicatePolicy: MarkdownDuplicatePolicy,
): MarkdownImportPlan {
  const existing = new Set(workspace.entries.map((entry) => titleKey(entry.title)));
  const seen = new Set<string>();
  const rows: MarkdownImportRow[] = items.map((item) => {
    if (!item.selected) return { item, status: 'unselected', match: null, message: 'Not selected.' };
    const { snapshot, message } = makeSnapshot(item);
    if (!snapshot) return { item, status: 'invalid', match: null, message };
    const key = titleKey(snapshot.title);
    const match = existing.has(key) ? 'archive' : seen.has(key) ? 'batch' : null;
    seen.add(key);
    const matchText = match === 'archive' ? 'an existing or archived entry' : 'an earlier selected file';
    if (match && duplicatePolicy === 'skip')
      return { item, status: 'skipped', match, message: `Skipped: title matches ${matchText}.` };
    return {
      item,
      status: 'ready',
      match,
      message: match ? `Will create a separate entry; title matches ${matchText}.` : 'Ready to import.',
      snapshot,
    };
  });
  return {
    rows,
    ready: rows.filter((row) => row.status === 'ready').length,
    skipped: rows.filter((row) => row.status === 'skipped').length,
    unselected: rows.filter((row) => row.status === 'unselected').length,
    invalid: rows.filter((row) => row.status === 'invalid').length,
  };
}

export type MarkdownImportResult =
  { ok: false; message: string } | { ok: true; workspace: Workspace; plan: MarkdownImportPlan };

/** Add all chosen entries in one workspace update; never replace existing data. */
export function applyMarkdownImport(
  workspace: Workspace,
  items: MarkdownImportItem[],
  duplicatePolicy: MarkdownDuplicatePolicy,
  now = new Date().toISOString(),
  nextId: () => string = createId,
): MarkdownImportResult {
  if (items.length > MARKDOWN_IMPORT_LIMITS.files)
    return { ok: false, message: 'Select no more than 50 Markdown files at a time.' };
  const plan = planMarkdownImport(workspace, items, duplicatePolicy);
  if (plan.invalid) return { ok: false, message: 'Fix or deselect entries that need attention.' };
  if (!plan.ready) return { ok: false, message: 'Select at least one entry to import.' };
  if (workspace.entries.length + plan.ready > workspaceLimits.entries)
    return {
      ok: false,
      message: `The archive can contain at most ${workspaceLimits.entries.toLocaleString()} entries, including archived entries. Nothing was imported.`,
    };
  const ids = new Set(workspace.entries.map((entry) => entry.id));
  const added: Entry[] = [];
  for (const row of plan.rows) {
    if (row.status !== 'ready' || !row.snapshot) continue;
    let id = '';
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = nextId();
      if (candidate && candidate.length <= 200 && !candidate.includes('\u0000') && !ids.has(candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) return { ok: false, message: 'Could not generate unique entry IDs. Nothing was imported.' };
    ids.add(id);
    added.push({
      ...row.snapshot,
      id,
      favorite: false,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      revisions: [],
    });
  }
  const result = workspaceSchema.safeParse({ ...workspace, entries: [...added, ...workspace.entries] });
  return result.success
    ? { ok: true, workspace: result.data, plan }
    : { ok: false, message: 'The resulting archive could not be validated. Nothing was imported.' };
}
