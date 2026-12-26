import type { Relationship, Workspace } from './archive';
import { isLocationParentType, validateLocationParent } from './locations';

type EditResult = { workspace: Workspace; error: string | null; changed: boolean };
type ConnectionChanges = Pick<Relationship, 'sourceId' | 'targetId' | 'type'>;

/**
 * Change an existing directional connection without replacing its ID or
 * changing either entry. An unchanged archived endpoint can be retained, but
 * an archived entry cannot be introduced as a new endpoint.
 */
export function editRelationship(
  workspace: Workspace,
  relationshipId: string,
  changes: ConnectionChanges,
): EditResult {
  const reject = (error: string): EditResult => ({ workspace, error, changed: false });
  const matches = workspace.relationships.filter((relationship) => relationship.id === relationshipId);
  if (matches.length !== 1) return reject('This connection is missing or ambiguous. Close and reopen it.');
  const original = matches[0];
  const type = changes.type.trim();
  if (!type || type.length > 60) return reject('Enter a relationship name between 1 and 60 characters.');
  if (changes.sourceId === changes.targetId) return reject('Choose two different entries.');
  const source = workspace.entries.find((entry) => entry.id === changes.sourceId);
  const target = workspace.entries.find((entry) => entry.id === changes.targetId);
  if (!source || !target) return reject('Choose two existing entries.');
  if (
    (source.archivedAt && source.id !== original.sourceId) ||
    (target.archivedAt && target.id !== original.targetId)
  ) {
    return reject('Restore an archived entry before making it a new endpoint.');
  }
  if (
    workspace.relationships.some(
      (relationship) =>
        relationship.id !== relationshipId &&
        relationship.sourceId === source.id &&
        relationship.targetId === target.id &&
        relationship.type.toLowerCase() === type.toLowerCase(),
    )
  ) {
    return reject('Those entries already have this directional connection.');
  }

  // Existing imported hierarchies may already contain cycles, multiple
  // parents, or archived endpoints. Merely retaining the same hierarchy edge
  // must not erase it or force an unrelated repair; new hierarchy edges must
  // satisfy the normal parent and cycle rules with this edge removed.
  const isParentEdge = source.type === 'World' && target.type === 'World' && isLocationParentType(type);
  const sameParentEdge =
    isParentEdge &&
    isLocationParentType(original.type) &&
    original.sourceId === source.id &&
    original.targetId === target.id;
  if (isParentEdge && !sameParentEdge) {
    const withoutOriginal = {
      ...workspace,
      relationships: workspace.relationships.filter((relationship) => relationship.id !== relationshipId),
    };
    const error = validateLocationParent(withoutOriginal, source.id, target.id);
    if (error) return reject(error);
  }

  if (original.sourceId === source.id && original.targetId === target.id && original.type === type) {
    return { workspace, error: null, changed: false };
  }
  return {
    workspace: {
      ...workspace,
      relationships: workspace.relationships.map((relationship) =>
        relationship.id === relationshipId
          ? { ...relationship, sourceId: source.id, targetId: target.id, type }
          : relationship,
      ),
    },
    error: null,
    changed: true,
  };
}
