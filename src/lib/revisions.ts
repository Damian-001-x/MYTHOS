import type { EntrySnapshot } from './archive';

export type RevisionChange = {
  label: string;
  kind: 'text' | 'notes' | 'image';
  before: string;
  after: string;
};

/** Compare the saved snapshot only. Favorites, links, collections and archive state are not revisions. */
export function compareSnapshots(before: EntrySnapshot, after: EntrySnapshot): RevisionChange[] {
  const changes: RevisionChange[] = [];
  const text = (label: string, left: string, right: string, kind: RevisionChange['kind'] = 'text') => {
    if (left !== right) changes.push({ label, kind, before: left, after: right });
  };
  const list = (values: string[]) => values.map((value) => `• ${JSON.stringify(value)}`).join('\n');
  const fields = (values: EntrySnapshot['fields']) =>
    values
      .map((field, index) => `${index + 1}. ${JSON.stringify(field.label)}: ${JSON.stringify(field.value)}`)
      .join('\n');

  text('Title', before.title, after.title);
  text('Type', before.type, after.type);
  text('Custom type', before.customType, after.customType);
  text('Status', before.status, after.status);
  text('Summary', before.summary, after.summary);
  text('Story & notes', before.body, after.body, 'notes');
  // Compare arrays before formatting so an embedded separator cannot conceal a change.
  if (JSON.stringify(before.aliases) !== JSON.stringify(after.aliases))
    changes.push({
      label: 'Aliases',
      kind: 'text',
      before: list(before.aliases),
      after: list(after.aliases),
    });
  if (JSON.stringify(before.tags) !== JSON.stringify(after.tags))
    changes.push({ label: 'Tags', kind: 'text', before: list(before.tags), after: list(after.tags) });
  if (
    before.fields.length !== after.fields.length ||
    before.fields.some(
      (field, index) =>
        field.label !== after.fields[index].label || field.value !== after.fields[index].value,
    )
  )
    changes.push({
      label: 'Details',
      kind: 'text',
      before: fields(before.fields),
      after: fields(after.fields),
    });
  text('Date', before.eventDate, after.eventDate);
  text('End date', before.eventEndDate, after.eventEndDate);
  text('Date precision', before.datePrecision, after.datePrecision);
  text('Era', before.eventEra, after.eventEra);
  text('Calendar', before.eventCalendar, after.eventCalendar);
  text(
    'Timeline order',
    before.eventOrder === null ? '' : String(before.eventOrder),
    after.eventOrder === null ? '' : String(after.eventOrder),
  );
  text('Cover', before.image, after.image, 'image');
  return changes;
}

export type DiffKind = 'unchanged' | 'removed' | 'added';
export type DiffChunk = { kind: DiffKind; text: string };
export type TextDiff = { chunks: DiffChunk[]; coarse: boolean };

// Bound quadratic work for imported or very long entries. Larger changes are
// still shown in full, but as whole removed/added blocks rather than a fine diff.
const MAX_LCS_CELLS = 100_000;
const MAX_CHANGED_LINES = 400;

export function diffLines(before: string, after: string): TextDiff {
  if (before === after) return { chunks: before ? [{ kind: 'unchanged', text: before }] : [], coarse: false };
  const left = before === '' ? [] : before.split('\n');
  const right = after === '' ? [] : after.split('\n');
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < left.length - prefix &&
    suffix < right.length - prefix &&
    left[left.length - suffix - 1] === right[right.length - suffix - 1]
  )
    suffix++;

  const a = left.slice(prefix, left.length - suffix);
  const b = right.slice(prefix, right.length - suffix);
  const groups: Array<{ kind: DiffKind; lines: string[] }> = [];
  function append(kind: DiffKind, lines: string[]) {
    if (!lines.length) return;
    const last = groups.at(-1);
    if (last?.kind === kind) {
      for (const line of lines) last.lines.push(line);
    } else groups.push({ kind, lines: [...lines] });
  }
  append('unchanged', left.slice(0, prefix));

  const coarse =
    a.length > MAX_CHANGED_LINES || b.length > MAX_CHANGED_LINES || a.length * b.length > MAX_LCS_CELLS;
  if (coarse) {
    append('removed', a);
    append('added', b);
  } else {
    const columns = b.length + 1;
    const table = new Uint16Array((a.length + 1) * columns);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * columns + j] =
          a[i] === b[j]
            ? table[(i + 1) * columns + j + 1] + 1
            : Math.max(table[(i + 1) * columns + j], table[i * columns + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        append('unchanged', [a[i]]);
        i++;
        j++;
      } else if (
        i < a.length &&
        (j === b.length || table[(i + 1) * columns + j] >= table[i * columns + j + 1])
      ) {
        append('removed', [a[i++]]);
      } else {
        append('added', [b[j++]]);
      }
    }
  }
  append('unchanged', suffix ? left.slice(left.length - suffix) : []);
  return { chunks: groups.map(({ kind, lines }) => ({ kind, text: lines.join('\n') })), coarse };
}
