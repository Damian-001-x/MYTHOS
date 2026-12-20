import { describe, expect, it } from 'vitest';
import { createSampleWorkspace, snapshotEntry } from './archive';
import { makeEntriesCsv, makeStaticHtml } from './exports';

describe('readable exports', () => {
  it('escapes untrusted text and omits archived entries, their links, and revision history from HTML', () => {
    const archive = createSampleWorkspace();
    const [entry, archived, target] = archive.entries;
    archive.universe.name = '<img src=x onerror=alert(1)>';
    entry.title = '<script>alert(1)</script>';
    entry.type = 'Custom';
    entry.customType = '<svg onload=alert(1)>';
    entry.summary = 'Untrusted <b>summary</b>';
    entry.body = '<img src="https://tracker.invalid/x">';
    entry.aliases = ['<alias>'];
    entry.tags = ['<tag>'];
    entry.fields = [{ label: '<label>', value: '<iframe src="https://tracker.invalid">' }];
    // The archive validator accepts the MIME/scheme case-insensitively.
    entry.image = 'DATA:IMAGE/PNG;base64,iVBORw0KGgo=';
    archived.title = 'PRIVATE_ARCHIVED_MARKER';
    archived.archivedAt = '2026-01-01T00:00:00.000Z';
    target.title = 'ACTIVE_TARGET';
    archive.relationships = [
      { id: 'active', sourceId: entry.id, targetId: target.id, type: '<active link>' },
      { id: 'private', sourceId: entry.id, targetId: archived.id, type: 'PRIVATE_LINK_MARKER' },
    ];
    const revision = snapshotEntry(entry);
    revision.body = 'PRIVATE_REVISION_MARKER';
    entry.revisions = [{ id: 'old', savedAt: '2026-01-01T00:00:00.000Z', snapshot: revision }];

    const html = makeStaticHtml(archive);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;svg onload=alert(1)&gt;');
    expect(html).toContain('&lt;label&gt;');
    expect(html).toContain('&lt;iframe src=&quot;https://tracker.invalid&quot;&gt;');
    expect(html).toContain('<img src="DATA:IMAGE/PNG;base64,iVBORw0KGgo=" alt="">');
    expect(html).toContain('&lt;active link&gt;');
    expect(html).toContain('ACTIVE_TARGET');
    expect(html).not.toMatch(/<script|<svg|<iframe|<img src="https:/i);
    expect(html).not.toContain('PRIVATE_ARCHIVED_MARKER');
    expect(html).not.toContain('PRIVATE_LINK_MARKER');
    expect(html).not.toContain('PRIVATE_REVISION_MARKER');
    expect(html).not.toContain('/images/');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('Notes (Markdown source)');
  });

  it('preserves fictional date details and filters archived entries in CSV', () => {
    const archive = createSampleWorkspace();
    const [entry, archived] = archive.entries;
    entry.eventDate = '';
    entry.eventEndDate = 'The Last Dawn';
    entry.datePrecision = 'Range';
    entry.eventEra = 'Third Age';
    entry.eventCalendar = 'Royal';
    entry.eventOrder = 0;
    archived.archivedAt = '2026-01-01T00:00:00.000Z';
    const html = makeStaticHtml(archive);
    expect(html).toContain('Unknown — The Last Dawn (Range · Third Age · Royal)');
    expect(html).toContain('<strong>Timeline order:</strong> 0');
    const csv = makeEntriesCsv([entry, archived]);
    expect(csv).toContain('"End date","Date precision","Timeline order","Era","Calendar"');
    expect(csv).toContain('"The Last Dawn","Range","0","Third Age","Royal"');
    expect(csv).not.toContain(archived.title);
  });

  it('escapes CSV cells and neutralizes common spreadsheet formula prefixes', () => {
    const archive = createSampleWorkspace();
    const entry = archive.entries[0];
    entry.title = '=HYPERLINK("https://example.invalid")';
    entry.summary = '\t+1+1';
    entry.aliases = ['A, B'];
    entry.tags = ['quoted "value"\r\nnext row'];
    const csv = makeEntriesCsv([entry]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=HYPERLINK(""https://example.invalid"")"');
    expect(csv).toContain('"\'\t+1+1"');
    expect(csv).toContain('"A, B"');
    expect(csv).toContain('"quoted ""value""\r\nnext row"');
    expect(csv).not.toContain(archive.entries[1].title);
  });

  it.each(['=1+1', '+1+1', '-1+1', '@cmd', '  =1+1', '\n1+1', '\r1+1', '\t1+1'])(
    'neutralizes the spreadsheet prefix in %j',
    (value) => {
      const entry = createSampleWorkspace().entries[0];
      entry.title = value;
      expect(makeEntriesCsv([entry])).toContain(`"'${value}"`);
    },
  );
});
