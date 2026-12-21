import { describe, expect, it } from 'vitest';
import { moveCollectionEntry } from './collection-order';

describe('collection order', () => {
  it('moves a member by one position without changing the original array', () => {
    const original = ['active-a', 'archived-b', 'active-c'];
    expect(moveCollectionEntry(original, 'active-c', -1)).toEqual(['active-a', 'active-c', 'archived-b']);
    expect(moveCollectionEntry(original, 'active-a', 1)).toEqual(['archived-b', 'active-a', 'active-c']);
    expect(original).toEqual(['active-a', 'archived-b', 'active-c']);
  });

  it('returns the original order at boundaries or for an unknown entry', () => {
    const original = ['a', 'b', 'c'];
    expect(moveCollectionEntry(original, 'a', -1)).toBe(original);
    expect(moveCollectionEntry(original, 'c', 1)).toBe(original);
    expect(moveCollectionEntry(original, 'missing', -1)).toBe(original);
    expect(moveCollectionEntry([], 'missing', 1)).toEqual([]);
  });
});
