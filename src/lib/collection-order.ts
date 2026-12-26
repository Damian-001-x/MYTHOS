function moveAt<T>(items: T[], from: number, direction: -1 | 1): T[] {
  const to = from + direction;
  if (from < 0 || to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Move one existing member by one position without mutating the saved order. */
export function moveCollectionEntry(ids: string[], id: string, direction: -1 | 1): string[] {
  return moveAt(ids, ids.indexOf(id), direction);
}

/** The workspace already stores collections in an ordered array. */
export function moveCollection<T extends { id: string }>(
  collections: T[],
  id: string,
  direction: -1 | 1,
): T[] {
  return moveAt(
    collections,
    collections.findIndex((item) => item.id === id),
    direction,
  );
}
