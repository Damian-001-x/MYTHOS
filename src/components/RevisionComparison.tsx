import { useMemo, useState } from 'react';
import { snapshotEntry, type Entry, type EntrySnapshot } from '../lib/archive';
import { compareSnapshots, diffLines } from '../lib/revisions';

function NotesDifference({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => diffLines(before, after), [before, after]);
  return (
    <div className="revision-notes">
      <p className="revision-diff-key">Removed, added, and unchanged lines are labeled below.</p>
      {diff.coarse && (
        <p className="revision-diff-key">
          This change is large, so the changed text is shown in complete blocks rather than line by line.
        </p>
      )}
      <div className="revision-diff-scroll" aria-label="Changes to story and notes">
        {diff.chunks.map((chunk, index) => (
          <div className={`revision-diff-chunk is-${chunk.kind}`} key={`${chunk.kind}-${index}`}>
            <strong>
              {chunk.kind === 'removed' ? 'Removed' : chunk.kind === 'added' ? 'Added' : 'Unchanged'}
            </strong>
            <pre>{chunk.text || '(empty line)'}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RevisionComparison({
  before,
  after,
  beforeLabel = 'Earlier',
  afterLabel = 'Current',
}: {
  before: EntrySnapshot;
  after: EntrySnapshot;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const changes = useMemo(() => compareSnapshots(before, after), [before, after]);
  return (
    <div className="revision-comparison">
      <p className="revision-change-count" role="status">
        {changes.length
          ? `${changes.length} ${changes.length === 1 ? 'field differs' : 'fields differ'}.`
          : 'No differences between these versions.'}
      </p>
      {changes.map((change) => (
        <section className="revision-difference" key={change.label} aria-label={change.label}>
          <h4>{change.label}</h4>
          {change.kind === 'notes' ? (
            <NotesDifference before={change.before} after={change.after} />
          ) : (
            <div className="revision-split">
              {[
                { label: beforeLabel, value: change.before },
                { label: afterLabel, value: change.after },
              ].map(({ label, value }) => (
                <div className="revision-value" key={label}>
                  <span>{label}</span>
                  {change.kind === 'image' && value ? (
                    <img src={value} alt={`${label} cover`} loading="lazy" />
                  ) : (
                    <p>{change.kind === 'image' ? 'No cover' : value || '—'}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** Mount comparisons only when opened; 40 long revisions should not all diff at once. */
export function CompareWithCurrent({ before, entry }: { before: EntrySnapshot; entry: Entry }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="revision-compare" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Compare with current</summary>
      {open && <RevisionComparison before={before} after={snapshotEntry(entry)} />}
    </details>
  );
}

export function RevisionWorkbench({ entry }: { entry: Entry }) {
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState('version:0');
  const [second, setSecond] = useState('current');
  const versions = [
    { value: 'current', label: `Current · ${entry.title}`, snapshot: snapshotEntry(entry) },
    ...entry.revisions.map((revision, index) => ({
      // An imported history can contain duplicate IDs or an ID called "current".
      // The index is only a temporary UI selection; it is never persisted.
      value: `version:${index}`,
      label: `Earlier version ${index + 1} · ${new Date(revision.savedAt).toLocaleString()} · ${revision.snapshot.title}`,
      snapshot: revision.snapshot,
    })),
  ];
  const left = versions.find((version) => version.value === first) ?? versions[0];
  const right = versions.find((version) => version.value === second) ?? versions[0];
  return (
    <details className="revision-workbench" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Compare any two versions</summary>
      {open && (
        <div className="revision-workbench-body">
          <p>
            Compare saved entry fields in either direction. Favorites, relationships, collections, and archive
            state are not part of a revision. Use the version list below to restore an earlier snapshot.
          </p>
          <div className="revision-selectors">
            <label>
              <span>First version</span>
              <select value={first} onChange={(event) => setFirst(event.target.value)}>
                {versions.map((version) => (
                  <option value={version.value} key={version.value}>
                    {version.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Second version</span>
              <select value={second} onChange={(event) => setSecond(event.target.value)}>
                {versions.map((version) => (
                  <option value={version.value} key={version.value}>
                    {version.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <RevisionComparison
            before={left.snapshot}
            after={right.snapshot}
            beforeLabel="First version"
            afterLabel="Second version"
          />
        </div>
      )}
    </details>
  );
}
