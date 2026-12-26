import { displayType, workspaceSchema, type Entry, type Workspace } from './archive';

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character]!,
  );
}

/** A self-contained, non-executable reading copy; JSON remains the backup. */
export function makeStaticHtml(workspace: Workspace): string {
  const archive = workspaceSchema.parse(workspace);
  const entries = archive.entries.filter((entry) => !entry.archivedAt);
  const names = new Map(entries.map((entry) => [entry.id, entry.title]));
  // Index only links between active entries, once, instead of scanning every
  // relationship for every article in a large archive.
  const linksByEntry = new Map<string, typeof archive.relationships>();
  for (const link of archive.relationships) {
    if (!names.has(link.sourceId) || !names.has(link.targetId)) continue;
    for (const id of [link.sourceId, link.targetId]) {
      const links = linksByEntry.get(id) ?? [];
      links.push(link);
      linksByEntry.set(id, links);
    }
  }
  const contents = entries
    .map(
      (entry, index) =>
        `<li><a href="#entry-${index + 1}">${escapeHtml(entry.title)}</a> <small>${escapeHtml(displayType(entry))}</small></li>`,
    )
    .join('\n');
  const articles = entries
    .map((entry, index) => {
      const image = entry.image.toLowerCase().startsWith('data:image/')
        ? `<img src="${escapeHtml(entry.image)}" alt="">`
        : '';
      const aliases = entry.aliases.length
        ? `<p><strong>Aliases:</strong> ${escapeHtml(entry.aliases.join(', '))}</p>`
        : '';
      const tags = entry.tags.length
        ? `<p><strong>Tags:</strong> ${escapeHtml(entry.tags.join(', '))}</p>`
        : '';
      const dates =
        entry.eventDate || entry.eventEndDate || entry.datePrecision === 'Unknown'
          ? [entry.eventDate || 'Unknown', entry.eventEndDate].filter(Boolean).join(' — ')
          : '';
      const dateContext = [
        entry.datePrecision !== 'Unspecified' && !(entry.datePrecision === 'Unknown' && !entry.eventDate)
          ? entry.datePrecision
          : '',
        entry.eventEra,
        entry.eventCalendar,
      ]
        .filter(Boolean)
        .join(' · ');
      const date = dates
        ? `<p><strong>Date:</strong> ${escapeHtml(dates)}${dateContext ? ` (${escapeHtml(dateContext)})` : ''}</p>`
        : '';
      const order =
        entry.eventOrder === null ? '' : `<p><strong>Timeline order:</strong> ${entry.eventOrder}</p>`;
      const fields = entry.fields
        .filter((field) => field.value.trim())
        .map((field) => `<dt>${escapeHtml(field.label)}</dt><dd>${escapeHtml(field.value)}</dd>`)
        .join('');
      const links = linksByEntry.get(entry.id) ?? [];
      const connections = links.length
        ? `<h3>Connections</h3><ul>${links.map((link) => `<li>${escapeHtml(names.get(link.sourceId)!)} — ${escapeHtml(link.type)} → ${escapeHtml(names.get(link.targetId)!)}</li>`).join('')}</ul>`
        : '';
      return `<article id="entry-${index + 1}">${image}<p class="eyebrow">${escapeHtml(displayType(entry))} · ${escapeHtml(entry.status)}</p><h2>${escapeHtml(entry.title)}</h2>${entry.summary ? `<p class="summary">${escapeHtml(entry.summary)}</p>` : ''}${aliases}${tags}${date}${order}${fields ? `<h3>Details</h3><dl>${fields}</dl>` : ''}${entry.body ? `<h3>Notes (Markdown source)</h3><pre>${escapeHtml(entry.body)}</pre>` : ''}${connections}<p><a href="#contents">Back to contents ↑</a></p></article>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escapeHtml(archive.universe.name)} · MYTHOS CODEX</title><style>
:root{color-scheme:dark;font-family:system-ui,sans-serif;background:#121115;color:#ede8dd}body{max-width:960px;margin:auto;padding:2rem;line-height:1.6}h1,h2,h3{font-family:Georgia,serif;color:#e2c99e}h1{font-size:2.5rem}a{color:#ead2a6}article{border:1px solid #544633;background:#1d1b20;border-radius:8px;padding:1.5rem;margin:1.5rem 0;overflow-wrap:anywhere}img{max-width:100%;max-height:360px;object-fit:contain}.eyebrow,small{color:#c1a57d}.summary{font-size:1.1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}dt{font-weight:bold;color:#e2c99e}dd{margin:0 0 1rem;white-space:pre-wrap}li{margin:.25rem 0}
@media print{:root{color-scheme:light;background:#fff;color:#171717}body{max-width:none;padding:0;font-size:10pt}h1,h2,h3,dt{color:#21180f}a{color:#21180f}article{background:#fff;border:0;border-top:1px solid #aaa;border-radius:0;padding:1rem 0;margin:1rem 0}img{max-height:3in;break-inside:avoid}.eyebrow,small{color:#554638}h2,h3{break-after:avoid}pre,dd{white-space:pre-wrap}}
</style></head><body><header><p class="eyebrow">MYTHOS CODEX · READABLE EXPORT</p><h1>${escapeHtml(archive.universe.name)}</h1><p>${escapeHtml(archive.universe.description)}</p><p>This is a reading copy, not a backup. Notes are shown as Markdown source; collections, archived entries and revision history are omitted. Bundled sample images are not included.</p></header><main><nav id="contents" aria-label="Entry contents"><h2>Contents</h2><ol>${contents}</ol></nav>${articles || '<p>No active entries.</p>'}</main></body></html>`;
}

function csvCell(value: string): string {
  // Common spreadsheet formula prefixes are neutralized. CSV is a reading
  // export, not a lossless backup, and spreadsheet behavior can vary.
  const safe = /^[\t\r\n]/.test(value) || /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Metadata for the currently filtered list; body, images and history are omitted. */
export function makeEntriesCsv(entries: Entry[]): string {
  const rows = [
    [
      'ID',
      'Title',
      'Type',
      'Custom type',
      'Status',
      'Summary',
      'Aliases',
      'Tags',
      'Structured details (JSON)',
      'Date',
      'End date',
      'Date precision',
      'Timeline order',
      'Era',
      'Calendar',
      'Created',
      'Updated',
    ],
    ...entries
      .filter((entry) => !entry.archivedAt)
      .map((entry) => [
        entry.id,
        entry.title,
        entry.type,
        entry.customType,
        entry.status,
        entry.summary,
        entry.aliases.join('; '),
        entry.tags.join('; '),
        JSON.stringify(entry.fields),
        entry.eventDate,
        entry.eventEndDate,
        entry.datePrecision,
        entry.eventOrder === null ? '' : String(entry.eventOrder),
        entry.eventEra,
        entry.eventCalendar,
        entry.createdAt,
        entry.updatedAt,
      ]),
  ];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
