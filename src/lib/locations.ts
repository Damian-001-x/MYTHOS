import type { Entry, Relationship, Workspace } from './archive';

// A location hierarchy is represented using ordinary directional connections:
// child World --part of--> parent World. No fixed geographic levels are imposed.
export const LOCATION_PARENT_TYPE = 'part of';

export function isLocationParentType(type: string): boolean {
  return type.trim().toLowerCase() === LOCATION_PARENT_TYPE;
}

/** Includes links to archived locations, which must not be silently discarded. */
export function locationParentLinks(workspace: Workspace): Relationship[] {
  const worldIds = new Set(
    workspace.entries.filter((entry) => entry.type === 'World').map((entry) => entry.id),
  );
  return workspace.relationships.filter(
    (link) => isLocationParentType(link.type) && worldIds.has(link.sourceId) && worldIds.has(link.targetId),
  );
}

/** Validate a new parent without modifying unrelated or archived connections. */
export function validateLocationParent(
  workspace: Workspace,
  childId: string,
  parentId: string,
): string | null {
  const child = workspace.entries.find((entry) => entry.id === childId);
  const parent = workspace.entries.find((entry) => entry.id === parentId);
  if (
    !child ||
    !parent ||
    child.type !== 'World' ||
    parent.type !== 'World' ||
    child.archivedAt ||
    parent.archivedAt
  )
    return 'Choose two available locations.';
  if (childId === parentId) return 'A location cannot be its own parent.';

  const links = locationParentLinks(workspace);
  const existing = links.filter((link) => link.sourceId === childId);
  if (existing.some((link) => link.targetId === parentId)) return 'These locations are already connected.';
  if (existing.length)
    return 'This location already has a parent. Remove that connection first, including any archived parent.';

  // Follow all parent links, including archived and imported links. An iterative
  // walk prevents deep or already-cyclic archives from exhausting the stack.
  const parents = new Map<string, string[]>();
  for (const link of links) {
    const list = parents.get(link.sourceId) ?? [];
    list.push(link.targetId);
    parents.set(link.sourceId, list);
  }
  const pending = [parentId];
  const visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === childId) return 'This parent would create a cycle in the location hierarchy.';
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...(parents.get(id) ?? []));
  }
  return null;
}

export interface LocationRow {
  entry: Entry;
  depth: number;
  parents: Entry[];
}

export interface LocationHierarchy {
  rows: LocationRow[];
  multipleParents: boolean;
  cycle: boolean;
}

/**
 * Produce a bounded, iterative forest for display. Imported connections can
 * contain multiple parents or cycles; show every active location once, retain
 * every parent label, and flag ambiguity rather than changing the archive.
 */
export function buildLocationHierarchy(workspace: Workspace): LocationHierarchy {
  const worlds = workspace.entries.filter((entry) => entry.type === 'World');
  const byId = new Map(worlds.map((entry) => [entry.id, entry]));
  const active = worlds.filter((entry) => !entry.archivedAt);
  const compare = (a: Entry, b: Entry) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  active.sort(compare);
  const links = locationParentLinks(workspace);
  const parents = new Map<string, Entry[]>();
  const outgoing = new Map<string, string[]>();
  const indegree = new Map(worlds.map((entry) => [entry.id, 0]));
  for (const link of links) {
    const parent = byId.get(link.targetId)!;
    const list = parents.get(link.sourceId) ?? [];
    list.push(parent);
    parents.set(link.sourceId, list);
    const destinations = outgoing.get(link.sourceId) ?? [];
    destinations.push(link.targetId);
    outgoing.set(link.sourceId, destinations);
    indegree.set(link.targetId, (indegree.get(link.targetId) ?? 0) + 1);
  }
  for (const list of parents.values()) list.sort(compare);
  const multipleParents = [...parents.values()].some((list) => list.length > 1);

  // Kahn's algorithm detects cycles even when imported links have multiple
  // parents, including links through locations that are currently archived.
  const queue = [...indegree].filter(([, count]) => count === 0).map(([id]) => id);
  let processed = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    processed += 1;
    for (const next of outgoing.get(id) ?? []) {
      const count = indegree.get(next)! - 1;
      indegree.set(next, count);
      if (count === 0) queue.push(next);
    }
  }
  const cycle = processed !== worlds.length;

  // Pick one visible parent for indentation only. All parents remain listed.
  const primaryParent = new Map<string, string>();
  const children = new Map<string, Entry[]>();
  for (const entry of active) {
    const parent = parents.get(entry.id)?.find((candidate) => !candidate.archivedAt);
    if (!parent) continue;
    primaryParent.set(entry.id, parent.id);
    const list = children.get(parent.id) ?? [];
    list.push(entry);
    children.set(parent.id, list);
  }
  for (const list of children.values()) list.sort(compare);
  const roots = active.filter((entry) => !primaryParent.has(entry.id));
  const rows: LocationRow[] = [];
  const visited = new Set<string>();
  const visit = (root: Entry) => {
    const stack = [{ entry: root, depth: 0 }];
    while (stack.length) {
      const current = stack.pop()!;
      if (visited.has(current.entry.id)) continue;
      visited.add(current.entry.id);
      rows.push({ ...current, parents: parents.get(current.entry.id) ?? [] });
      const nested = children.get(current.entry.id) ?? [];
      for (let index = nested.length - 1; index >= 0; index -= 1)
        stack.push({ entry: nested[index], depth: current.depth + 1 });
    }
  };
  for (const root of roots) visit(root);
  // Cycles have no root. They still appear exactly once and remain editable.
  for (const entry of active) if (!visited.has(entry.id)) visit(entry);
  return { rows, multipleParents, cycle };
}
