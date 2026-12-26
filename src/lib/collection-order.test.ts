import { describe, expect, it } from 'vitest';
import { moveCollection, moveCollectionEntry } from './collection-order';

describe('collection order', () => {
  it('moves a member by one position without changing the original array', () => {
    const original = ['active-a', 'archived-b', 'active-c'];
    expect(moveCollectionEntry(original, 'active-c', -1)).toEqual(['active-a', 'active-c', 'archived-b']);
    expect(moveCollectionEntry(original, 'active-a', 1)).toEqual(['archived-b', 'active-a', 'active-c']);
    expect(original).toEqual(['active-a', 'archived-b', 'active-c']);
  });

  it('moves a collection without mutating its members or the original list', () => {
    const original = [
      { id: 'a', entryIds: ['1', '2'] },
      { id: 'b', entryIds: ['3'] },
      { id: 'c', entryIds: [] },
    ];
    const reordered = moveCollection(original, 'c', -1);
    expect(reordered.map((item) => item.id)).toEqual(['a', 'c', 'b']);
    expect(reordered[0]).toBe(original[0]);
    expect(reordered[1]).toBe(original[2]);
    expect(original.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(moveCollection(original, 'a', -1)).toBe(original);
    expect(moveCollection(original, 'c', 1)).toBe(original);
    expect(moveCollection(original, 'missing', 1)).toBe(original);
  });

  it('returns the original order at boundaries or for an unknown entry', () => {
    const original = ['a', 'b', 'c'];
    expect(moveCollectionEntry(original, 'a', -1)).toBe(original);
    expect(moveCollectionEntry(original, 'c', 1)).toBe(original);
    expect(moveCollectionEntry(original, 'missing', -1)).toBe(original);
    expect(moveCollectionEntry([], 'missing', 1)).toEqual([]);
  });
});
