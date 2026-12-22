import { parseAdvancedSearch } from './advanced-search';

type DateField = 'created' | 'updated';
type DateComparison = '=' | '<' | '<=' | '>' | '>=';
type DateConditionResult = { ok: true; query: string } | { ok: false; message: string };

/**
 * Add a date condition without changing or dropping the current search.
 * Literal searches are quoted as a text condition with equivalent matching;
 * invalid or overlong queries remain untouched.
 */
export function appendDateCondition(
  query: string,
  field: DateField,
  comparison: DateComparison,
  day: string,
): DateConditionResult {
  if (!['created', 'updated'].includes(field) || !['=', '<', '<=', '>', '>='].includes(comparison))
    return { ok: false, message: 'Choose a supported date field and comparison.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, message: 'Choose a valid UTC calendar date.' };
  const condition = `${field}:${comparison}${day}`;
  const date = parseAdvancedSearch(`? ${condition}`);
  if (!date.advanced || date.error) return { ok: false, message: 'Choose a valid UTC calendar date.' };

  const existing = query.trim();
  let prefix = '?';
  if (existing) {
    const parsed = parseAdvancedSearch(query);
    if (parsed.advanced) {
      if (parsed.error)
        return { ok: false, message: 'Fix the current advanced search before adding a date condition.' };
      prefix = existing;
    } else {
      // The advanced text clause matches the same archive fields as a literal
      // search. Escape both characters understood by the quoted-token parser.
      if (existing.length > 200)
        return {
          ok: false,
          message: 'Shorten the current literal search to 200 characters before adding a date.',
        };
      prefix = `? text:"${existing.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
  }
  const next = `${prefix} ${condition}`;
  if (next.length > 500) return { ok: false, message: 'The combined search would exceed 500 characters.' };
  const parsed = parseAdvancedSearch(next);
  if (!parsed.advanced || parsed.error)
    return {
      ok: false,
      message: parsed.advanced && parsed.error ? parsed.error : 'Could not add this date condition.',
    };
  return { ok: true, query: next };
}
