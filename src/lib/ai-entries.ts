import { z } from 'zod';
import {
  createId,
  datePrecisions,
  entryTypes,
  snapshotEntry,
  snapshotSchema,
  updateEntry,
  workspaceLimits,
  workspaceSchema,
  type Entry,
  type EntrySnapshot,
  type EntryType,
  type Workspace,
} from './archive';

export const AI_NEW_ENTRY_LIMIT = 5;
export const AI_ENTRY_BATCH_LIMIT = 10;
export type AiCreateType = EntryType | 'Mixed';
export type AiSaveMode = 'review' | 'automatic';

const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !value.includes('\u0000'))
    .optional()
    .default('');

// A model response is untrusted text, not an archive object. In particular,
// unknown properties such as IDs, images, status and relationships are never
// copied into an entry. Defaults make modest omissions recoverable.
const proposalSchema = z.object({
  title: text(120),
  type: z.enum(entryTypes).optional(),
  customType: text(60),
  summary: text(500),
  body: text(8000),
  aliases: z.array(text(80)).max(20).optional().default([]),
  tags: z.array(text(40)).max(20).optional().default([]),
  fields: z
    .array(z.object({ label: text(60), value: text(2000) }))
    .max(30)
    .optional()
    .default([]),
  eventDate: text(120),
  eventEndDate: text(120),
  datePrecision: z.enum(datePrecisions).optional().default('Unspecified'),
  eventCalendar: text(120),
  eventEra: text(120),
  eventOrder: z.number().finite().nullable().optional().default(null),
});
const responseSchema = z.object({ entries: z.array(proposalSchema).min(1).max(AI_NEW_ENTRY_LIMIT) });
export type AiEntryProposal = z.infer<typeof proposalSchema>;

function nameKey(value: string): string {
  return value.trim().normalize('NFKC').toLowerCase();
}

function uniqueNames(values: string[]): string[] {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const clean = value.trim();
    const key = nameKey(clean);
    // The ordinary editor uses comma-separated inputs. Do not create a value
    // that would silently split the next time the entry is edited.
    if (!key || clean.includes(',') || seen.has(key)) return [];
    seen.add(key);
    return [clean];
  });
}

/** Parse exactly one JSON document (optionally in a Markdown JSON fence). */
export function parseAiEntryResponse(answer: string, maximum: number): AiEntryProposal[] {
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > AI_NEW_ENTRY_LIMIT || answer.length > 12_000) {
    throw new Error('The AI returned an invalid entry proposal. Nothing was changed.');
  }
  const trimmed = answer.trim();
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  let data: unknown;
  try {
    data = JSON.parse(fence ? fence[1] : trimmed);
  } catch {
    throw new Error('The AI did not return valid entry data. Nothing was changed; try again.');
  }
  const result = responseSchema.safeParse(data);
  if (!result.success || result.data.entries.length > maximum) {
    throw new Error('The AI returned entry data outside the supported limits. Nothing was changed.');
  }
  return result.data.entries.map((proposal) => {
    const names = new Set<string>();
    const fields = proposal.fields.flatMap((field) => {
      const label = field.label.trim();
      const value = field.value.trim();
      const key = nameKey(label);
      if (!key || !value || names.has(key)) return [];
      names.add(key);
      return [{ label, value }];
    });
    return {
      ...proposal,
      title: proposal.title.trim(),
      customType: proposal.customType.trim(),
      summary: proposal.summary.trim(),
      body: proposal.body.trim(),
      aliases: uniqueNames(proposal.aliases),
      tags: uniqueNames(proposal.tags),
      fields,
    };
  });
}

/** Turn a new proposal into an ordinary Draft; model-controlled metadata is ignored. */
export function proposedNewEntry(
  proposal: AiEntryProposal,
  requestedType: AiCreateType,
  customType: string,
): EntrySnapshot {
  const type = requestedType === 'Mixed' ? proposal.type : requestedType;
  if (!type || !proposal.title) {
    throw new Error('A generated entry is missing its name or type. Nothing was changed; try again.');
  }
  const isEvent = type === 'Event';
  const result = snapshotSchema.safeParse({
    title: proposal.title,
    type,
    customType:
      type === 'Custom'
        ? requestedType === 'Custom'
          ? customType.trim() || proposal.customType
          : proposal.customType
        : '',
    aliases: proposal.aliases,
    fields: proposal.fields,
    summary: proposal.summary,
    body: proposal.body,
    status: 'Draft',
    tags: proposal.tags,
    image: '',
    eventDate: isEvent ? proposal.eventDate : '',
    eventEndDate: isEvent ? proposal.eventEndDate : '',
    datePrecision: isEvent ? proposal.datePrecision : 'Unspecified',
    eventCalendar: isEvent ? proposal.eventCalendar : '',
    eventEra: isEvent ? proposal.eventEra : '',
    eventOrder: isEvent ? proposal.eventOrder : null,
  });
  if (!result.success) throw new Error('A generated entry is invalid. Nothing was changed; try again.');
  return result.data;
}

const responseFormat =
  'Return only valid JSON: {"entries":[{"title":"","type":"Character","customType":"","summary":"","body":"","aliases":[],"tags":[],"fields":[{"label":"","value":""}],"eventDate":"","eventEndDate":"","datePrecision":"Unspecified","eventCalendar":"","eventEra":"","eventOrder":null}]}. ' +
  'Types: Character, World, Faction, Ability, Artifact, Lore, Event, Species, Custom. ' +
  'Keep each entry concise; use empty strings or arrays for unknown values. No Markdown fence or extra text.';

export function createEntriesQuestion(brief: string, count: number, type: AiCreateType, customType: string) {
  return [
    `Create up to ${count} distinct worldbuilding ${count === 1 ? 'entry' : 'entries'}. ${type === 'Mixed' ? 'Choose the appropriate type for each.' : `Every entry must have type ${type}.`}`,
    ...(type === 'Custom' && customType.trim()
      ? [`The custom type is ${JSON.stringify(customType.trim())}.`]
      : []),
    'Give each a name and useful creative details; these are fictional drafts, not established facts.',
    responseFormat,
    `Creative brief: ${JSON.stringify(brief.trim())}`,
  ].join('\n');
}

export function completeEntryQuestion(guidance: string) {
  return [
    'Suggest creative additions for the single entry in the context. Fill missing description, notes and named details, and suggest relevant details. If notes already exist, offer a short continuation rather than rewriting them. Do not assume unseen archive content.',
    responseFormat,
    ...(guidance.trim() ? [`Creative guidance: ${JSON.stringify(guidance.trim())}`] : []),
  ].join('\n');
}

/** Exactly the excerpt shown to the user. Never includes IDs, images, revisions or other entries. */
export function completionContext(entry: Entry): string {
  const excerpt = JSON.stringify(
    {
      title: entry.title,
      type: entry.type,
      customType: entry.customType,
      status: entry.status,
      summary: entry.summary,
      aliases: entry.aliases,
      tags: entry.tags,
      details: entry.fields.map((field) => ({
        label: field.label,
        value: field.value.length > 200 ? `${field.value.slice(0, 200)}… [truncated]` : field.value,
      })),
      ...(entry.type === 'Event'
        ? {
            timeline: {
              date: entry.eventDate,
              endDate: entry.eventEndDate,
              precision: entry.datePrecision,
              calendar: entry.eventCalendar,
              era: entry.eventEra,
              order: entry.eventOrder,
            },
          }
        : {}),
      notes: entry.body.length > 2000 ? `${entry.body.slice(0, 2000)}… [truncated]` : entry.body,
    },
    null,
    2,
  );
  return excerpt.length > 6000
    ? `${excerpt.slice(0, 6000)}\n[Excerpt truncated at 6,000 characters.]`
    : excerpt;
}

type ChangeOperation =
  | 'summary'
  | 'body'
  | 'append-body'
  | 'customType'
  | 'aliases'
  | 'tags'
  | 'detail'
  | 'eventDate'
  | 'eventEndDate'
  | 'datePrecision'
  | 'eventCalendar'
  | 'eventEra'
  | 'eventOrder';
export type AiEntryChange = {
  id: string;
  label: string;
  value: string;
  operation: ChangeOperation;
  values?: string[];
  detailLabel?: string;
  defaultSelected: boolean;
};

/** Describe only additive changes. Review can also explicitly append to nonempty notes/lists. */
export function completionChanges(
  entry: Entry,
  proposal: AiEntryProposal,
  mode: AiSaveMode,
): AiEntryChange[] {
  const changes: AiEntryChange[] = [];
  const add = (operation: ChangeOperation, label: string, value: string, defaultSelected = true) => {
    if (value.trim()) changes.push({ id: operation, label, value, operation, defaultSelected });
  };
  if (!entry.summary.trim()) add('summary', 'Short description', proposal.summary);
  if (!entry.body.trim()) add('body', 'Story & notes', proposal.body);
  else if (
    mode === 'review' &&
    proposal.body.trim() &&
    !entry.body.includes(proposal.body.trim()) &&
    entry.body.length + proposal.body.length + 2 <= 50_000
  ) {
    add('append-body', 'Append to story & notes', proposal.body, false);
  }
  if (entry.type === 'Custom' && !entry.customType.trim())
    add('customType', 'Custom type', proposal.customType);
  for (const key of ['aliases', 'tags'] as const) {
    const existing = entry[key];
    const existingKeys = new Set(existing.map(nameKey));
    const values = proposal[key]
      .filter((value) => !existingKeys.has(nameKey(value)))
      .slice(0, 20 - existing.length);
    if (values.length && (!existing.length || mode === 'review')) {
      changes.push({
        id: key,
        label: `${existing.length ? 'Add ' : ''}${key === 'aliases' ? 'aliases' : 'tags'}`,
        value: values.join(', '),
        values,
        operation: key,
        defaultSelected: !existing.length,
      });
    }
  }
  let slots = 30 - entry.fields.length;
  for (const field of proposal.fields) {
    const key = nameKey(field.label);
    const matches = entry.fields.filter((item) => nameKey(item.label) === key);
    // Duplicate existing labels are ambiguous; never choose one arbitrarily.
    if (matches.length > 1 || (matches.length === 1 && matches[0].value.trim())) continue;
    if (!matches.length && slots-- <= 0) continue;
    changes.push({
      id: `detail:${key}`,
      label: `Detail: ${field.label}`,
      value: field.value,
      detailLabel: field.label,
      operation: 'detail',
      defaultSelected: true,
    });
  }
  if (entry.type === 'Event') {
    // "Unknown" is an intentional date state, not an empty date to invent over.
    if (entry.datePrecision !== 'Unknown' && !entry.eventDate.trim())
      add('eventDate', 'Fictional date', proposal.eventDate);
    if (entry.datePrecision !== 'Unknown' && !entry.eventEndDate.trim())
      add('eventEndDate', 'End date', proposal.eventEndDate);
    if (entry.datePrecision === 'Unspecified' && proposal.datePrecision !== 'Unspecified')
      add('datePrecision', 'Date precision', proposal.datePrecision);
    if (!entry.eventCalendar.trim()) add('eventCalendar', 'Calendar', proposal.eventCalendar);
    if (!entry.eventEra.trim()) add('eventEra', 'Era', proposal.eventEra);
    if (entry.eventOrder === null && proposal.eventOrder !== null)
      add('eventOrder', 'Timeline order', String(proposal.eventOrder));
  }
  return changes;
}

function applyChanges(entry: Entry, changes: AiEntryChange[]): EntrySnapshot {
  const snapshot = snapshotEntry(entry);
  for (const change of changes) {
    switch (change.operation) {
      case 'summary':
      case 'body':
      case 'customType':
      case 'eventDate':
      case 'eventEndDate':
      case 'eventCalendar':
      case 'eventEra':
        snapshot[change.operation] = change.value;
        break;
      case 'append-body':
        snapshot.body = `${snapshot.body}${snapshot.body.endsWith('\n\n') ? '' : '\n\n'}${change.value}`;
        break;
      case 'aliases':
      case 'tags':
        snapshot[change.operation] = [...snapshot[change.operation], ...(change.values ?? [])];
        break;
      case 'detail': {
        const label = change.detailLabel ?? '';
        const index = snapshot.fields.findIndex((field) => nameKey(field.label) === nameKey(label));
        if (index === -1) snapshot.fields.push({ label, value: change.value });
        else snapshot.fields[index] = { ...snapshot.fields[index], value: change.value };
        break;
      }
      case 'datePrecision':
        snapshot.datePrecision = change.value as EntrySnapshot['datePrecision'];
        break;
      case 'eventOrder':
        snapshot.eventOrder = Number(change.value);
        break;
    }
  }
  return snapshotSchema.parse(snapshot);
}

export type AiEntryApplication =
  | { kind: 'create'; entries: EntrySnapshot[] }
  | {
      kind: 'complete';
      mode: AiSaveMode;
      entries: {
        id: string;
        expected: EntrySnapshot;
        updatedAt: string;
        proposal: AiEntryProposal;
        selected: string[];
      }[];
    };
export type AiEntryApplyResult =
  | { ok: false; message: string }
  | { ok: true; workspace: Workspace; added: number; completed: number; changes: number; skipped: number };

/** Apply a validated batch atomically, never replacing existing content. */
export function applyAiEntryBatch(
  workspace: Workspace,
  application: AiEntryApplication,
  now = new Date().toISOString(),
  nextId: () => string = createId,
): AiEntryApplyResult {
  let added = 0;
  let completed = 0;
  let changes = 0;
  let skipped = 0;
  let entries = workspace.entries;
  if (application.kind === 'create') {
    if (application.entries.length > AI_NEW_ENTRY_LIMIT)
      return { ok: false, message: 'Too many generated entries in one batch. Nothing was changed.' };
    const titles = new Set(entries.map((entry) => nameKey(entry.title)));
    const ids = new Set(entries.map((entry) => entry.id));
    const additions: Entry[] = [];
    for (const candidate of application.entries) {
      const parsed = snapshotSchema.safeParse(candidate);
      if (!parsed.success || parsed.data.status !== 'Draft' || parsed.data.image !== '')
        return { ok: false, message: 'A generated entry is invalid. Nothing was changed.' };
      const title = nameKey(parsed.data.title);
      if (titles.has(title)) {
        skipped += 1;
        continue;
      }
      titles.add(title);
      let id = '';
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidateId = nextId();
        if (
          candidateId &&
          candidateId.length <= 200 &&
          !candidateId.includes('\u0000') &&
          !ids.has(candidateId)
        ) {
          id = candidateId;
          break;
        }
      }
      if (!id) return { ok: false, message: 'Could not create unique entry IDs. Nothing was changed.' };
      ids.add(id);
      additions.push({
        ...parsed.data,
        id,
        favorite: false,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        revisions: [],
      });
    }
    if (entries.length + additions.length > workspaceLimits.entries)
      return { ok: false, message: 'This archive has reached its entry limit. Nothing was changed.' };
    added = additions.length;
    if (added) entries = [...additions, ...entries];
  } else {
    if (application.entries.length > AI_ENTRY_BATCH_LIMIT)
      return { ok: false, message: 'Too many entries in one batch. Nothing was changed.' };
    const seen = new Set<string>();
    const replacements = new Map<string, Entry>();
    for (const item of application.entries) {
      if (seen.has(item.id))
        return { ok: false, message: 'An entry was selected twice. Nothing was changed.' };
      seen.add(item.id);
      if (!item.selected.length) continue;
      const entry = entries.find((candidate) => candidate.id === item.id);
      if (
        !entry ||
        entry.archivedAt ||
        entry.updatedAt !== item.updatedAt ||
        JSON.stringify(snapshotEntry(entry)) !== JSON.stringify(item.expected)
      ) {
        return {
          ok: false,
          message: 'An entry changed while AI was working. Nothing was changed; start again.',
        };
      }
      const proposal = proposalSchema.safeParse(item.proposal);
      if (!proposal.success)
        return { ok: false, message: 'A generated suggestion is invalid. Nothing was changed.' };
      const allowed = completionChanges(entry, proposal.data, application.mode);
      const selected = new Set(item.selected);
      const chosen = allowed.filter((change) => selected.has(change.id));
      if (!chosen.length) continue;
      const snapshot = applyChanges(entry, chosen);
      const updated = updateEntry(entry, snapshot, now);
      if (updated !== entry) {
        replacements.set(entry.id, updated);
        completed += 1;
        changes += chosen.length;
      }
    }
    if (completed) entries = entries.map((entry) => replacements.get(entry.id) ?? entry);
  }
  if (!added && !completed) return { ok: true, workspace, added, completed, changes, skipped };
  const validated = workspaceSchema.safeParse({ ...workspace, entries });
  return validated.success
    ? { ok: true, workspace: validated.data, added, completed, changes, skipped }
    : { ok: false, message: 'The resulting archive could not be validated. Nothing was changed.' };
}
