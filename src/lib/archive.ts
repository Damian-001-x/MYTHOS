import { z } from 'zod';

export const STORAGE_KEY = 'mythos-codex.workspace.v1';

export const entryTypes = [
  'Character',
  'World',
  'Faction',
  'Ability',
  'Artifact',
  'Lore',
  'Event',
  'Species',
  'Custom',
] as const;
export const datePrecisions = ['Unspecified', 'Exact', 'Approximate', 'Range', 'Unknown'] as const;
export const canonStatuses = [
  'Canon',
  'Draft',
  'Provisional',
  'Disputed',
  'Deprecated',
  'Alternate',
] as const;
export const archivePages = [
  'all',
  'characters',
  'worlds',
  'factions',
  'abilities',
  'artifacts',
  'lore',
  'species',
  'custom',
] as const;
export const archiveSorts = ['Recently edited', 'Newest created', 'Name A–Z'] as const;
export const DETAIL_FIELD_LIMIT = 30;
export const workspaceLimits = {
  entries: 5000,
  relationships: 20000,
  collections: 1000,
  revisions: 40,
  savedViews: 100,
  visualViews: 100,
  visualViewNodeSelections: 10_000,
  customTypeDefinitions: 100,
} as const;

const safeImageSchema = z
  .string()
  .max(1600000)
  .refine((value) => {
    if (!value) return true;
    if (/^\/images\/[a-z0-9_./-]+$/i.test(value) && !value.includes('..')) return true;
    return /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value);
  }, 'Use a supported local image.');

export const snapshotSchema = z.object({
  title: z.string().trim().min(1).max(120),
  type: z.enum(entryTypes),
  customType: z.string().trim().max(60).default(''),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  fields: z
    .array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().max(2000) }))
    .max(DETAIL_FIELD_LIMIT)
    .default([]),
  summary: z.string().max(500),
  body: z.string().max(50000),
  status: z.enum(canonStatuses),
  tags: z.array(z.string().max(40)).max(20),
  image: safeImageSchema,
  eventDate: z.string().max(120),
  eventEndDate: z.string().max(120).default(''),
  datePrecision: z.enum(datePrecisions).default('Unspecified'),
  eventCalendar: z.string().max(120).default(''),
  eventEra: z.string().max(120).default(''),
  eventOrder: z.number().finite().nullable(),
});

const revisionSchema = z.object({
  id: z.string().min(1).max(200),
  savedAt: z.string().datetime(),
  snapshot: snapshotSchema,
});

const entrySchema = snapshotSchema.extend({
  id: z.string().min(1).max(200),
  favorite: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  archivedAt: z.string().datetime().nullable(),
  revisions: z.array(revisionSchema).max(workspaceLimits.revisions),
});

const relationshipSchema = z.object({
  id: z.string().min(1).max(200),
  sourceId: z.string().min(1).max(200),
  targetId: z.string().min(1).max(200),
  type: z.string().trim().min(1).max(60),
});

const collectionSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500),
  entryIds: z.array(z.string().min(1).max(200)).max(workspaceLimits.entries),
});

export const savedViewSchema = z
  .strictObject({
    id: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(80),
    page: z.enum(archivePages),
    query: z.string().max(500),
    filterType: z.union([z.literal('All types'), z.enum(entryTypes)]),
    status: z.union([z.literal('All statuses'), z.enum(canonStatuses)]),
    tag: z.string().max(40),
    favoritesOnly: z.boolean(),
    sort: z.enum(archiveSorts),
    layout: z.enum(['grid', 'list']),
  })
  .refine((view) => view.page === 'all' || view.filterType === 'All types', {
    path: ['filterType'],
    message: 'Type filters are only available on All entries.',
  });

// HTML input limits and the SQL validator use JavaScript UTF-16 code units.
// Zod's Unicode-aware max check alone can accept more code units than that.
const visualText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => value.length <= max);
const visualId = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.length <= 200);
const visualName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((value) => value.length <= 80);

const timelineViewSchema = z.strictObject({
  id: visualId,
  name: visualName,
  kind: z.literal('timeline'),
  direction: z.enum(['Chronological', 'Reverse chronological']),
  era: visualText(120),
  calendar: visualText(120),
  tag: visualText(40),
  relatedId: visualText(200),
});

const graphViewSchema = z
  .strictObject({
    id: visualId,
    name: visualName,
    kind: z.literal('graph'),
    query: visualText(500),
    relationshipType: visualText(60),
    focusId: visualText(200),
    pinnedIds: z.array(visualId).max(11),
    expandedIds: z.array(visualId).max(11),
    hiddenIds: z.array(visualId).max(workspaceLimits.entries),
    zoom: z.number().finite().min(0.75).max(2.5),
    panX: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
    panY: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
  })
  .superRefine((view, context) => {
    const allIds = [...view.pinnedIds, ...view.expandedIds, ...view.hiddenIds];
    if (
      view.pinnedIds.length + view.expandedIds.length > 11 ||
      new Set(allIds).size !== allIds.length ||
      (!!view.focusId && view.hiddenIds.includes(view.focusId))
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Diagram node selections must be distinct and fit the diagram.',
      });
    }
  });

export const visualViewSchema = z.discriminatedUnion('kind', [timelineViewSchema, graphViewSchema]);

export const customTypeIcons = ['star', 'book', 'compass', 'shield', 'flame', 'gem'] as const;
// Template fields are edited one per line, so reject embedded line breaks
// rather than silently splitting a restored label when it is edited later.
const customLabel = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => value.length <= 60 && !/[\r\n]/.test(value));
export const customTypeDefinitionSchema = z
  .strictObject({
    id: visualId,
    name: customLabel,
    icon: z.enum(customTypeIcons),
    fields: z.array(customLabel).max(DETAIL_FIELD_LIMIT),
  })
  .superRefine((definition, context) => {
    if (new Set(definition.fields).size !== definition.fields.length)
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Template field names must be distinct.' });
  });

const workspaceShape = {
  universe: z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(500),
    isSample: z.boolean(),
  }),
  entries: z.array(entrySchema).max(workspaceLimits.entries),
  relationships: z.array(relationshipSchema).max(workspaceLimits.relationships),
  collections: z.array(collectionSchema).max(workspaceLimits.collections),
  savedViews: z.array(savedViewSchema).max(workspaceLimits.savedViews),
};
const workspaceFieldsSchema = z.object(workspaceShape);
function validateWorkspace(data: z.infer<typeof workspaceFieldsSchema>, context: z.RefinementCtx) {
  const ids = new Set(data.entries.map((entry) => entry.id));
  if (ids.size !== data.entries.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Entry IDs must be unique.' });
  }
  const relationshipIds = new Set<string>();
  const relationshipKeys = new Set<string>();
  for (const relationship of data.relationships) {
    const key = `${relationship.sourceId}\0${relationship.type.toLowerCase()}\0${relationship.targetId}`;
    if (
      relationshipIds.has(relationship.id) ||
      relationshipKeys.has(key) ||
      relationship.sourceId === relationship.targetId ||
      !ids.has(relationship.sourceId) ||
      !ids.has(relationship.targetId)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Relationships must be unique and reference two existing entries.',
      });
      break;
    }
    relationshipIds.add(relationship.id);
    relationshipKeys.add(key);
  }
  const collectionIds = new Set<string>();
  for (const collection of data.collections) {
    if (
      collectionIds.has(collection.id) ||
      collection.entryIds.some((id) => !ids.has(id)) ||
      new Set(collection.entryIds).size !== collection.entryIds.length
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Collections must be unique and reference existing entries.',
      });
      break;
    }
    collectionIds.add(collection.id);
  }
  const viewIds = new Set(data.savedViews.map((view) => view.id));
  if (viewIds.size !== data.savedViews.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Saved view IDs must be unique.' });
  }
}

const workspaceV3Schema = z
  .object({ schemaVersion: z.literal(3), ...workspaceShape })
  .superRefine(validateWorkspace);
function validateVisualWorkspace(
  data: { visualViews: z.infer<typeof visualViewSchema>[] },
  context: z.RefinementCtx,
) {
  if (new Set(data.visualViews.map((view) => view.id)).size !== data.visualViews.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Visual view IDs must be unique.' });
  }
  const nodeSelections = data.visualViews.reduce(
    (count, view) =>
      view.kind === 'graph'
        ? count + view.pinnedIds.length + view.expandedIds.length + view.hiddenIds.length
        : count,
    0,
  );
  if (nodeSelections > workspaceLimits.visualViewNodeSelections) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Visual views contain too many diagram node selections.',
    });
  }
}

// Distinct schema versions prevent older clients from silently discarding fields.
const workspaceV4Schema = z
  .object({
    schemaVersion: z.literal(4),
    ...workspaceShape,
    visualViews: z.array(visualViewSchema).max(workspaceLimits.visualViews),
  })
  .superRefine(validateWorkspace)
  .superRefine(validateVisualWorkspace);
const workspaceV5Schema = z
  .object({
    schemaVersion: z.literal(5),
    ...workspaceShape,
    visualViews: z.array(visualViewSchema).max(workspaceLimits.visualViews),
    customTypeDefinitions: z.array(customTypeDefinitionSchema).max(workspaceLimits.customTypeDefinitions),
  })
  .superRefine(validateWorkspace)
  .superRefine(validateVisualWorkspace)
  .superRefine((data, context) => {
    if (new Set(data.customTypeDefinitions.map((item) => item.id)).size !== data.customTypeDefinitions.length)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Custom type definition IDs must be unique.',
      });
  });

// Upgrade older archives on read. Version 3 makes clients predating saved views
// reject new backups rather than silently dropping the views on their next save.
export const workspaceSchema = z.preprocess(
  (value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const archive = value as Record<string, unknown>;
      // Do not silently strip newer-only data from a mislabeled legacy document.
      if (
        ([1, 2, 3].includes(archive.schemaVersion as number) && 'visualViews' in archive) ||
        ([1, 2, 3, 4].includes(archive.schemaVersion as number) && 'customTypeDefinitions' in archive)
      )
        return { ...archive, schemaVersion: null };
      if (archive.schemaVersion === 1 || archive.schemaVersion === 2) {
        return {
          ...archive,
          schemaVersion: 3,
          savedViews: 'savedViews' in archive ? archive.savedViews : [],
        };
      }
    }
    return value;
  },
  z.union([workspaceV3Schema, workspaceV4Schema, workspaceV5Schema]),
);

export type EntryType = (typeof entryTypes)[number];
export type CanonStatus = (typeof canonStatuses)[number];
export type EntrySnapshot = z.infer<typeof snapshotSchema>;
export type Entry = z.infer<typeof entrySchema>;
export type Relationship = z.infer<typeof relationshipSchema>;
export type Collection = z.infer<typeof collectionSchema>;
export type SavedView = z.infer<typeof savedViewSchema>;
export type TimelineView = z.infer<typeof timelineViewSchema>;
export type GraphView = z.infer<typeof graphViewSchema>;
export type VisualView = z.infer<typeof visualViewSchema>;
export type CustomTypeDefinition = z.infer<typeof customTypeDefinitionSchema>;
export type ArchivePageId = (typeof archivePages)[number];
export type Workspace = z.infer<typeof workspaceSchema>;

export function visualViewsOf(workspace: Workspace): VisualView[] {
  return workspace.schemaVersion === 3 ? [] : workspace.visualViews;
}
export function customTypeDefinitionsOf(workspace: Workspace): CustomTypeDefinition[] {
  return workspace.schemaVersion === 5 ? workspace.customTypeDefinitions : [];
}

/** For equality checks only: empty newer lists are semantically equivalent to
 * an older shape. Never use this to prepare a cloud write: explicit empty lists
 * distinguish intentional removal from an old client's incomplete document. */
export function comparableWorkspace(workspace: Workspace): Workspace {
  if (workspace.schemaVersion === 5 && !workspace.customTypeDefinitions.length) {
    const { customTypeDefinitions: _empty, ...base } = workspace;
    return comparableWorkspace({ ...base, schemaVersion: 4 });
  }
  if (workspace.schemaVersion === 4 && !workspace.visualViews.length) {
    const { visualViews: _empty, ...base } = workspace;
    return { ...base, schemaVersion: 3 };
  }
  return workspace;
}

export const typeLabels: Record<EntryType, string> = {
  Character: 'Characters',
  World: 'Worlds & Realms',
  Faction: 'Factions & Kingdoms',
  Ability: 'Abilities & Powers',
  Artifact: 'Artifacts',
  Lore: 'Lore & History',
  Event: 'Events',
  Species: 'Species & Creatures',
  Custom: 'Custom Entries',
};

export const typeDescriptions: Record<EntryType, string> = {
  Character: 'The people, creatures, and legends who bring your world to life.',
  World: 'From distant realms to the places that feel like home.',
  Faction: 'The houses, kingdoms, and orders that shape your world.',
  Ability: 'Magic, skills, and the rules that give them meaning.',
  Artifact: 'Objects of power, consequence, and untold stories.',
  Lore: 'The myths, histories, and knowledge that hold it all together.',
  Event: 'The defining moments that shaped your world.',
  Species: 'The creatures, peoples, and beings that inhabit your world.',
  Custom: 'The ideas that deserve a category all their own.',
};

export const fieldTemplates: Record<EntryType, string[]> = {
  Character: ['Titles', 'Species', 'Occupation', 'Origin', 'Appearance', 'Motivations', 'Fears'],
  World: ['Location type', 'Parent location', 'Environment', 'Culture', 'Government'],
  Faction: ['Organization type', 'Motto', 'Founder', 'Leader', 'Headquarters', 'Objectives'],
  Ability: ['Category', 'Source', 'Effects', 'Costs', 'Limitations'],
  Artifact: ['Object type', 'Creator', 'Materials', 'Functions', 'Current owner', 'Condition'],
  Lore: ['Subject', 'Sources', 'Conflicting accounts'],
  Event: ['Location', 'Participants', 'Causes', 'Consequences'],
  Species: ['Classification', 'Origin', 'Habitat', 'Traits', 'Lifespan', 'Culture'],
  Custom: [],
};

export function displayType(entry: Pick<Entry, 'type' | 'customType'>): string {
  return entry.type === 'Custom' && entry.customType ? entry.customType : entry.type;
}

export function createId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}

export function snapshotEntry(entry: Entry): EntrySnapshot {
  const {
    title,
    type,
    customType,
    aliases,
    fields,
    summary,
    body,
    status,
    tags,
    image,
    eventDate,
    eventEndDate,
    datePrecision,
    eventCalendar,
    eventEra,
    eventOrder,
  } = entry;
  return {
    title,
    type,
    customType,
    aliases: [...aliases],
    fields: fields.map((field) => ({ ...field })),
    summary,
    body,
    status,
    tags: [...tags],
    image,
    eventDate,
    eventEndDate,
    datePrecision,
    eventCalendar,
    eventEra,
    eventOrder,
  };
}

export function updateEntry(entry: Entry, snapshot: EntrySnapshot, now = new Date().toISOString()): Entry {
  const valid = snapshotSchema.parse(snapshot);
  if (JSON.stringify(snapshotEntry(entry)) === JSON.stringify(valid)) return entry;
  return {
    ...entry,
    ...valid,
    updatedAt: now,
    revisions: [{ id: createId(), savedAt: now, snapshot: snapshotEntry(entry) }, ...entry.revisions].slice(
      0,
      workspaceLimits.revisions,
    ),
  };
}

export function restoreRevision(entry: Entry, revisionId: string, now = new Date().toISOString()): Entry {
  const matches = entry.revisions.filter((item) => item.id === revisionId);
  // Old or imported backups may have duplicate revision IDs. Never restore an
  // arbitrary matching snapshot if its identity is ambiguous.
  return matches.length === 1 ? updateEntry(entry, matches[0].snapshot, now) : entry;
}

export function addRelationship(
  workspace: Workspace,
  sourceId: string,
  targetId: string,
  type: string,
): Workspace {
  const cleanType = type.trim();
  if (
    !cleanType ||
    cleanType.length > 60 ||
    sourceId === targetId ||
    workspace.relationships.length >= workspaceLimits.relationships
  )
    return workspace;
  const source = workspace.entries.find((entry) => entry.id === sourceId && !entry.archivedAt);
  const target = workspace.entries.find((entry) => entry.id === targetId && !entry.archivedAt);
  if (
    !source ||
    !target ||
    workspace.relationships.some(
      (item) =>
        item.sourceId === sourceId &&
        item.targetId === targetId &&
        item.type.toLowerCase() === cleanType.toLowerCase(),
    )
  )
    return workspace;
  return {
    ...workspace,
    relationships: [...workspace.relationships, { id: createId(), sourceId, targetId, type: cleanType }],
  };
}

export function searchEntries(entries: Entry[], relationships: Relationship[], query: string): Entry[] {
  const term = query.trim().toLocaleLowerCase();
  const active = entries.filter((entry) => !entry.archivedAt);
  if (!term) return active;
  const names = new Map(entries.map((entry) => [entry.id, entry.title]));
  const neighbors = new Map<string, string[]>();
  for (const link of relationships) {
    const source = names.get(link.sourceId);
    const target = names.get(link.targetId);
    if (target) {
      const list = neighbors.get(link.sourceId) ?? [];
      list.push(target);
      neighbors.set(link.sourceId, list);
    }
    if (source) {
      const list = neighbors.get(link.targetId) ?? [];
      list.push(source);
      neighbors.set(link.targetId, list);
    }
  }
  return active.filter((entry) =>
    [
      entry.title,
      entry.type,
      entry.customType,
      entry.summary,
      entry.body,
      entry.status,
      entry.eventEra,
      entry.eventCalendar,
      ...entry.aliases,
      ...entry.fields.flatMap((field) => [field.label, field.value]),
      ...entry.tags,
      ...(neighbors.get(entry.id) ?? []),
    ].some((value) => value.toLocaleLowerCase().includes(term)),
  );
}

export function formatRelative(iso: string): string {
  const date = new Date(iso);
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function makeEntryMarkdown(workspace: Workspace, entry: Entry): string {
  const lines = [`# ${entry.title}`, '', `**Type:** ${displayType(entry)} · **Status:** ${entry.status}`, ''];
  if (entry.aliases.length) lines.push(`**Aliases:** ${entry.aliases.join(', ')}`, '');
  if (entry.tags.length) lines.push(`**Tags:** ${entry.tags.join(', ')}`, '');
  if (entry.eventDate || entry.datePrecision === 'Unknown') {
    const date = [entry.eventDate || 'Unknown', entry.eventEndDate].filter(Boolean).join(' — ');
    const context = [
      entry.datePrecision !== 'Unspecified' ? entry.datePrecision : '',
      entry.eventEra,
      entry.eventCalendar,
    ]
      .filter(Boolean)
      .join(' · ');
    lines.push(`**Date:** ${date}${context ? ` (${context})` : ''}`, '');
  }
  if (entry.summary) lines.push(`> ${entry.summary.replace(/\n/g, '\n> ')}`, '');
  if (entry.fields.length)
    lines.push(
      '## Details',
      '',
      ...entry.fields
        .filter((field) => field.value.trim())
        .map((field) => `- **${field.label}:** ${field.value}`),
      '',
    );
  if (entry.body) lines.push(entry.body, '');
  const links = workspace.relationships.filter(
    (relationship) => relationship.sourceId === entry.id || relationship.targetId === entry.id,
  );
  if (links.length) {
    lines.push('## Connections', '');
    for (const link of links) {
      const source = workspace.entries.find((item) => item.id === link.sourceId);
      const target = workspace.entries.find((item) => item.id === link.targetId);
      if (source && target) lines.push(`- ${source.title} — ${link.type} → ${target.title}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function makeMarkdown(workspace: Workspace): string {
  const lines = [
    `# ${workspace.universe.name}`,
    '',
    workspace.universe.description,
    '',
    '> Exported from Mythos Codex.',
    '',
  ];
  for (const type of entryTypes) {
    const entries = workspace.entries.filter((entry) => entry.type === type && !entry.archivedAt);
    if (!entries.length) continue;
    lines.push(`## ${typeLabels[type]}`, '');
    for (const entry of entries) {
      lines.push(
        `### ${entry.title}`,
        '',
        `**Status:** ${entry.status}${entry.tags.length ? ` · **Tags:** ${entry.tags.join(', ')}` : ''}`,
        '',
      );
      if (entry.type === 'Custom' && entry.customType) lines.push(`**Type:** ${entry.customType}`, '');
      if (entry.aliases.length) lines.push(`**Aliases:** ${entry.aliases.join(', ')}`, '');
      if (entry.eventDate) {
        const date = [entry.eventDate, entry.eventEndDate].filter(Boolean).join(' — ');
        const context = [
          entry.datePrecision !== 'Unspecified' ? entry.datePrecision : '',
          entry.eventEra,
          entry.eventCalendar,
        ]
          .filter(Boolean)
          .join(' · ');
        lines.push(`**Date:** ${date}${context ? ` (${context})` : ''}`, '');
      }
      if (entry.fields.length) {
        lines.push(
          '**Details**',
          '',
          ...entry.fields.map((field) => `- **${field.label}:** ${field.value}`),
          '',
        );
      }
      if (entry.summary) lines.push(`> ${entry.summary.replace(/\n/g, '\n> ')}`, '');
      if (entry.body) lines.push(entry.body, '');
      const links = workspace.relationships.filter(
        (relationship) => relationship.sourceId === entry.id || relationship.targetId === entry.id,
      );
      if (links.length) {
        lines.push('**Connections**', '');
        for (const link of links) {
          const source = workspace.entries.find((item) => item.id === link.sourceId);
          const target = workspace.entries.find((item) => item.id === link.targetId);
          if (source && target) lines.push(`- ${source.title} — ${link.type} → ${target.title}`);
        }
        lines.push('');
      }
    }
  }
  return lines.join('\n');
}

function ago(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

export function createSampleWorkspace(): Workspace {
  const sample = (
    id: string,
    type: EntryType,
    title: string,
    summary: string,
    body: string,
    image: string,
    tags: string[],
    status: CanonStatus,
    hours: number,
    extra: Partial<Entry> = {},
  ): Entry => ({
    id,
    type,
    title,
    customType: '',
    aliases: [],
    fields: [],
    summary,
    body,
    image,
    tags,
    status,
    favorite: false,
    createdAt: ago(hours + 240),
    updatedAt: ago(hours),
    archivedAt: null,
    revisions: [],
    eventDate: '',
    eventEndDate: '',
    datePrecision: 'Unspecified',
    eventCalendar: '',
    eventEra: '',
    eventOrder: null,
    ...extra,
  });
  return {
    schemaVersion: 3,
    universe: {
      name: 'The Aetherian Chronicles',
      description: 'A world of forgotten kingdoms, ancient magic, and stories waiting to be told.',
      isSample: true,
    },
    entries: [
      sample(
        'el-01',
        'Character',
        'Elowen Veyr',
        'The last keeper of a promise written in the stars.',
        'Once a scholar of the royal court, Elowen became the reluctant guardian of the Astral Compass after the fall of the old kingdom. She believes the truth of the Sundering has been deliberately forgotten.\n\nHer greatest strength is her patience; her greatest fear is discovering what the Compass was made to find.',
        '/images/character.webp',
        ['Keeper', 'Main cast', 'Starbound'],
        'Canon',
        2,
        { favorite: true },
      ),
      sample(
        'world-01',
        'World',
        'The Crownlands of Aether',
        'A kingdom built on the echoes of an older world.',
        'Between the Shattered Coast and the northern mountains lie the Crownlands: a realm of weathered citadels, quiet magic, and histories written by the victors. The capital still bears the scars of the Sundering.',
        '/images/realm-card.webp',
        ['Kingdom', 'Aether'],
        'Canon',
        22,
        { favorite: true },
      ),
      sample(
        'art-01',
        'Artifact',
        'The Astral Compass',
        'It points not north, but toward what has been lost.',
        'An intricate instrument of gold and blackened silver. Its inner crystal turns toward the nearest fragment of a forgotten truth. The Order has guarded it for generations, though none agree on who made it.',
        '/images/artifact.webp',
        ['Relic', 'Starbound'],
        'Canon',
        45,
        { favorite: true },
      ),
      sample(
        'fac-01',
        'Faction',
        'The Gilded Order',
        'An ancient order sworn to keep the old stories alive.',
        'Part historians, part guardians, the Order keeps the remaining records of the age before the Veil. Its members wear a small eight-pointed star and swear an oath never to alter a memory.',
        '/images/realm-hero.webp',
        ['Order', 'Aether'],
        'Canon',
        70,
      ),
      sample(
        'el-02',
        'Character',
        'Kael Ashborne',
        'A cartographer searching for a place that vanished.',
        'Kael maps coastlines that no longer appear on any official chart. His search brought him to the Gilded Order, where he found a fragment of a map that seems to change each night.',
        '/images/keeper.webp',
        ['Cartographer', 'Main cast'],
        'Draft',
        94,
      ),
      sample(
        'world-02',
        'World',
        'The Shattered Coast',
        'Where the sea remembers what the world has forgotten.',
        'A chain of storm-beaten islands scattered along the western edge of Aether. Sailors say that on moonless nights the ruins beneath the water ring like bells.',
        '/images/realm-hero.webp',
        ['Coast', 'Aether'],
        'Provisional',
        120,
      ),
      sample(
        'lore-01',
        'Lore',
        'The Weave Between Worlds',
        'The invisible current beneath all things.',
        'The Weave is not a source of power so much as a connection between things. To alter one thread is to disturb another. Scholars disagree on whether the Veil was woven to protect the world, or to imprison it.',
        '/images/artifact.webp',
        ['Magic', 'Origins'],
        'Draft',
        151,
      ),
      sample(
        'ability-01',
        'Ability',
        'Starbinding',
        'The rare art of reading light as memory.',
        'Starbinders can draw fleeting impressions from starlight held in certain crystals. Every reading carries a cost: a memory of the reader is lost for a single night.',
        '/images/artifact.webp',
        ['Magic', 'Starbound'],
        'Provisional',
        180,
      ),
      sample(
        'event-01',
        'Event',
        'The Sundering of the Veil',
        'The night the sky broke and the old maps fell silent.',
        'The defining catastrophe of the Third Age. Cities vanished from the maps, the tides changed, and the Gilded Order began its long watch over the remaining records.',
        '/images/realm-hero.webp',
        ['Third Age', 'Turning point'],
        'Canon',
        210,
        { eventDate: '842 of the Third Age', eventOrder: 842 },
      ),
      sample(
        'event-02',
        'Event',
        'The Oath of First Light',
        'The founding of the Gilded Order.',
        'At the first dawn after the Sundering, seven survivors gathered in the ruined observatory and promised to preserve what remained.',
        '/images/realm-card.webp',
        ['Third Age', 'Order'],
        'Canon',
        235,
        { eventDate: '843 of the Third Age', eventOrder: 843 },
      ),
    ],
    relationships: [
      { id: 'rel-01', sourceId: 'el-01', targetId: 'art-01', type: 'guardian of' },
      { id: 'rel-02', sourceId: 'el-01', targetId: 'fac-01', type: 'member of' },
      { id: 'rel-03', sourceId: 'el-02', targetId: 'fac-01', type: 'ally of' },
      { id: 'rel-04', sourceId: 'fac-01', targetId: 'world-01', type: 'based in' },
      { id: 'rel-05', sourceId: 'event-01', targetId: 'world-02', type: 'reshaped' },
      { id: 'rel-06', sourceId: 'event-02', targetId: 'fac-01', type: 'founded' },
      { id: 'rel-07', sourceId: 'ability-01', targetId: 'lore-01', type: 'draws from' },
      { id: 'rel-08', sourceId: 'art-01', targetId: 'lore-01', type: 'connected to' },
      { id: 'rel-09', sourceId: 'el-01', targetId: 'el-02', type: 'mentor to' },
    ],
    collections: [
      {
        id: 'col-01',
        name: 'The Founding Legends',
        description: 'The people and stories at the heart of Aether.',
        entryIds: ['el-01', 'art-01', 'event-01'],
      },
      {
        id: 'col-02',
        name: 'Keepers of the Light',
        description: 'Those entrusted with the stories of the past.',
        entryIds: ['el-01', 'el-02', 'fac-01'],
      },
      {
        id: 'col-03',
        name: 'Places of Power',
        description: 'Where the old world still leaves its mark.',
        entryIds: ['world-01', 'world-02'],
      },
    ],
    savedViews: [],
  };
}

export function createBlankWorkspace(name: string): Workspace {
  return {
    schemaVersion: 3,
    universe: {
      name: name.trim() || 'My Universe',
      description: 'Every world begins with a story.',
      isSample: false,
    },
    entries: [],
    relationships: [],
    collections: [],
    savedViews: [],
  };
}
