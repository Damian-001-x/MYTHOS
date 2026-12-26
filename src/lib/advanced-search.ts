import { searchEntries, type Collection, type Entry, type Relationship } from './archive';

// Advanced queries are opt-in so ordinary search, including existing saved
// views, keeps its literal substring behavior. A saved query remains plain text
// in the existing archive format and can be backed up or synced unchanged.
type Field =
  | 'text'
  | 'title'
  | 'summary'
  | 'notes'
  | 'alias'
  | 'tag'
  | 'type'
  | 'status'
  | 'collection'
  | 'favorite'
  | 'calendar'
  | 'era'
  | 'eventdate'
  | 'precision'
  | 'field'
  | 'linked'
  | 'link'
  | 'has'
  | 'created'
  | 'updated';
type DateComparison = '=' | '<' | '<=' | '>' | '>=';
type Clause = {
  field: Field;
  value: string;
  exclude: boolean;
  detailLabel?: string;
  comparison?: DateComparison;
};
type Parsed = { advanced: false } | { advanced: true; clauses: Clause[]; error: string | null };

const fields = new Set<Field>([
  'text',
  'title',
  'summary',
  'notes',
  'alias',
  'tag',
  'type',
  'status',
  'collection',
  'favorite',
  'calendar',
  'era',
  'eventdate',
  'precision',
  'field',
  'linked',
  'link',
  'has',
  'created',
  'updated',
]);
const presence = new Set(['image', 'links', 'notes', 'details', 'aliases', 'revisions', 'collection']);
const precisions = new Set(['unspecified', 'exact', 'approximate', 'range', 'unknown']);
const normalize = (value: string) => value.trim().toLocaleLowerCase();

export function parseAdvancedSearch(query: string): Parsed {
  const input = query.trimStart();
  if (!/^\?\s/.test(input)) return { advanced: false };
  const source = input.slice(1).trim();
  const invalid = (message: string): Parsed => ({ advanced: true, clauses: [], error: message });
  if (!source) return invalid('Add a search condition after ? to filter entries.');

  // Whitespace separates conditions outside quotes. Quotes group spaces, and
  // backslashes inside quotes allow a literal quote or backslash.
  const tokens: string[] = [];
  let current = '';
  let quoted = false;
  let escaped = false;
  for (const character of source) {
    if (escaped) {
      current += character;
      escaped = false;
    } else if (quoted && character === '\\') {
      escaped = true;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && /\s/.test(character)) {
      if (current) tokens.push(current);
      current = '';
    } else {
      current += character;
    }
  }
  if (quoted || escaped) return invalid('Close the quoted value before searching.');
  if (current) tokens.push(current);
  if (!tokens.length || tokens.length > 16) return invalid('Use between 1 and 16 search conditions.');

  const clauses: Clause[] = [];
  for (const token of tokens) {
    const exclude = token.startsWith('-');
    const term = exclude ? token.slice(1) : token;
    const colon = term.indexOf(':');
    const field = colon < 0 ? 'text' : normalize(term.slice(0, colon));
    const value = normalize(colon < 0 ? term : term.slice(colon + 1));
    if (!fields.has(field as Field)) {
      return invalid('Unknown search field. Open Advanced search tips for the supported fields.');
    }
    if (!value || value.length > 200)
      return invalid('Each condition needs a value of at most 200 characters.');
    if (field === 'has' && !presence.has(value)) {
      return invalid(
        'Use has:image, has:links, has:notes, has:details, has:aliases, has:revisions, or has:collection.',
      );
    }
    if (field === 'favorite' && value !== 'true' && value !== 'false') {
      return invalid('Use favorite:true or favorite:false.');
    }
    if (field === 'precision' && !precisions.has(value)) {
      return invalid('Use precision:unspecified, exact, approximate, range, or unknown.');
    }
    if (field === 'field') {
      const separator = value.indexOf('=');
      const label = value.slice(0, separator).trim();
      const detailValue = value.slice(separator + 1).trim();
      if (separator < 1 || !label || !detailValue) {
        return invalid('For a detail, use field:"label=value" with both a label and a value.');
      }
      clauses.push({ field, value: detailValue, detailLabel: label, exclude });
    } else if (field === 'created' || field === 'updated') {
      const date = /^(<=|>=|<|>|=)?(\d{4}-\d{2}-\d{2})$/.exec(value);
      const day = date?.[2];
      const parsedDay = day ? new Date(`${day}T00:00:00.000Z`) : null;
      if (
        !day ||
        !parsedDay ||
        !Number.isFinite(parsedDay.getTime()) ||
        parsedDay.toISOString().slice(0, 10) !== day
      ) {
        return invalid('Use a valid UTC date as created:>=YYYY-MM-DD or updated:<YYYY-MM-DD.');
      }
      clauses.push({ field, value: day, comparison: (date?.[1] || '=') as DateComparison, exclude });
    } else {
      clauses.push({ field: field as Field, value, exclude });
    }
  }
  return { advanced: true, clauses, error: null };
}

export function searchArchiveQuery(
  entries: Entry[],
  relationships: Relationship[],
  query: string,
  collections: Collection[] = [],
) {
  const parsed = parseAdvancedSearch(query);
  if (!parsed.advanced) return { entries: searchEntries(entries, relationships, query), error: null };
  if (parsed.error) return { entries: [], error: parsed.error };

  const names = new Map(entries.map((entry) => [entry.id, entry.title]));
  const collectionMembers = new Map<string, Set<string>>();
  const anyCollection = new Set<string>();
  for (const collection of collections) {
    const key = normalize(collection.name);
    const members = collectionMembers.get(key) ?? new Set<string>();
    for (const id of collection.entryIds) {
      members.add(id);
      anyCollection.add(id);
    }
    collectionMembers.set(key, members);
  }
  const links = new Map<string, { names: string[]; types: string[] }>();
  function addLink(id: string, name: string | undefined, type: string) {
    const list = links.get(id) ?? { names: [], types: [] };
    if (name) list.names.push(normalize(name));
    list.types.push(normalize(type));
    links.set(id, list);
  }
  for (const relationship of relationships) {
    addLink(relationship.sourceId, names.get(relationship.targetId), relationship.type);
    addLink(relationship.targetId, names.get(relationship.sourceId), relationship.type);
  }
  const includes = (text: string, value: string) => text.toLocaleLowerCase().includes(value);
  const matches = (entry: Entry, clause: Clause): boolean => {
    const { value } = clause;
    const connections = links.get(entry.id);
    switch (clause.field) {
      case 'title':
        return includes(entry.title, value);
      case 'summary':
        return includes(entry.summary, value);
      case 'notes':
        return includes(entry.body, value);
      case 'collection':
        return collectionMembers.get(value)?.has(entry.id) ?? false;
      case 'favorite':
        return entry.favorite === (value === 'true');
      case 'calendar':
        return includes(entry.eventCalendar, value);
      case 'era':
        return includes(entry.eventEra, value);
      case 'eventdate':
        return includes(entry.eventDate, value) || includes(entry.eventEndDate, value);
      case 'precision':
        return normalize(entry.datePrecision) === value;
      case 'alias':
        return entry.aliases.some((alias) => includes(alias, value));
      case 'tag':
        return entry.tags.some((tag) => normalize(tag) === value);
      case 'type':
        return (
          normalize(entry.type) === value ||
          (entry.type === 'Custom' && normalize(entry.customType) === value)
        );
      case 'status':
        return normalize(entry.status) === value;
      case 'created':
      case 'updated': {
        // Workspace timestamps are validated ISO UTC strings. Compare calendar
        // days rather than local time so saved views behave the same everywhere.
        const day = (clause.field === 'created' ? entry.createdAt : entry.updatedAt).slice(0, 10);
        switch (clause.comparison) {
          case '<':
            return day < value;
          case '<=':
            return day <= value;
          case '>':
            return day > value;
          case '>=':
            return day >= value;
          default:
            return day === value;
        }
      }
      case 'field':
        return entry.fields.some(
          (detail) => normalize(detail.label) === clause.detailLabel && includes(detail.value, value),
        );
      case 'linked':
        return connections?.names.some((name) => name.includes(value)) ?? false;
      case 'link':
        return connections?.types.some((type) => type === value) ?? false;
      case 'has':
        switch (value) {
          case 'image':
            return Boolean(entry.image);
          case 'links':
            return Boolean(connections?.types.length);
          case 'notes':
            return Boolean(entry.body.trim());
          case 'details':
            return entry.fields.some((detail) => Boolean(detail.value.trim()));
          case 'aliases':
            return entry.aliases.length > 0;
          case 'revisions':
            return entry.revisions.length > 0;
          case 'collection':
            return anyCollection.has(entry.id);
          default:
            return false;
        }
      case 'text':
        return [
          entry.title,
          entry.type,
          entry.customType,
          entry.summary,
          entry.body,
          entry.status,
          entry.eventEra,
          entry.eventCalendar,
          ...entry.aliases,
          ...entry.fields.flatMap((detail) => [detail.label, detail.value]),
          ...entry.tags,
          ...(connections?.names ?? []),
        ].some((part) => includes(part, value));
    }
  };
  return {
    entries: entries.filter(
      (entry) =>
        !entry.archivedAt && parsed.clauses.every((clause) => matches(entry, clause) !== clause.exclude),
    ),
    error: null,
  };
}
