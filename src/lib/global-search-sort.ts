import type { Entry } from './archive';

export const globalSearchSorts = ['Recently updated', 'Relevance', 'Name A–Z', 'Newest created'] as const;
export type GlobalSearchSort = (typeof globalSearchSorts)[number];

/** Rank a literal match without changing which entries matched. */
function relevance(entry: Entry, term: string): number {
  const title = entry.title.toLocaleLowerCase();
  const aliases = entry.aliases.map((alias) => alias.toLocaleLowerCase());
  if (title === term) return 100;
  if (aliases.some((alias) => alias === term)) return 90;
  if (title.startsWith(term)) return 80;
  if (aliases.some((alias) => alias.startsWith(term))) return 70;
  if (title.includes(term)) return 60;
  if (aliases.some((alias) => alias.includes(term))) return 50;
  if (entry.tags.some((tag) => tag.toLocaleLowerCase() === term)) return 45;
  if (entry.tags.some((tag) => tag.toLocaleLowerCase().includes(term))) return 40;
  if (entry.summary.toLocaleLowerCase().includes(term)) return 30;
  if (
    entry.fields.some((field) =>
      [field.label, field.value].some((text) => text.toLocaleLowerCase().includes(term)),
    )
  )
    return 20;
  // The caller has already established a match, possibly in notes, type,
  // status, date metadata, or a connected entry's name.
  return 10;
}

/** Sort a new array; relevance ties fall back to recent edits, then input order. */
export function sortGlobalSearchResults(entries: Entry[], query: string, sort: GlobalSearchSort): Entry[] {
  const term = query.trim().toLocaleLowerCase();
  const ranked = entries.map((entry, index) => ({
    entry,
    index,
    score: sort === 'Relevance' && term ? relevance(entry, term) : 0,
  }));
  ranked.sort((a, b) => {
    if (sort === 'Relevance' && a.score !== b.score) return b.score - a.score;
    if (sort === 'Name A–Z') return a.entry.title.localeCompare(b.entry.title) || a.index - b.index;
    if (sort === 'Newest created')
      return b.entry.createdAt.localeCompare(a.entry.createdAt) || a.index - b.index;
    return b.entry.updatedAt.localeCompare(a.entry.updatedAt) || a.index - b.index;
  });
  return ranked.map(({ entry }) => entry);
}
