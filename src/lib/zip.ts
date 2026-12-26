import { strToU8, zip, type Zippable } from 'fflate';
import { makeEntryMarkdown, workspaceSchema, type Workspace } from './archive';

function slug(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'entry'
  );
}

function dataImage(value: string): { bytes: Uint8Array; extension: string } | null {
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([a-z0-9+/=]+)$/i.exec(value);
  if (!match) return null;
  const binary = atob(match[2]);
  return {
    bytes: Uint8Array.from(binary, (character) => character.charCodeAt(0)),
    extension: match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase(),
  };
}

/** A readable export, not a full backup: archived entries and revision history remain in JSON only. */
export async function makeMarkdownZip(workspace: Workspace): Promise<Uint8Array> {
  const archive = workspaceSchema.parse(workspace);
  const files: Zippable = {};
  const omitted: string[] = [];
  const active = archive.entries.filter((entry) => !entry.archivedAt);
  for (const [index, entry] of active.entries()) {
    const basename = `${String(index + 1).padStart(4, '0')}-${slug(entry.title)}`;
    let image: { bytes: Uint8Array; extension: string } | null = null;
    if (entry.image.startsWith('data:')) {
      try {
        image = dataImage(entry.image);
        if (!image) omitted.push(entry.title);
      } catch {
        omitted.push(entry.title);
      }
    } else if (entry.image.startsWith('/images/') && !entry.image.includes('..')) {
      try {
        const response = await fetch(entry.image, { redirect: 'error' });
        if (!response.ok) throw new Error('Image unavailable');
        const bytes = new Uint8Array(await response.arrayBuffer());
        const extension = entry.image.split('.').pop()?.toLowerCase();
        if (
          !extension ||
          !['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension) ||
          bytes.length > 1600000
        )
          throw new Error('Unsupported image');
        image = { bytes, extension: extension === 'jpeg' ? 'jpg' : extension };
      } catch {
        omitted.push(entry.title);
      }
    }
    const imagePath = image ? `media/${basename}.${image.extension}` : '';
    if (image) files[imagePath] = image.bytes;
    const markdown = makeEntryMarkdown(archive, entry);
    const cover = imagePath ? `![Cover for ${entry.title.replace(/[\[\]]/g, '')}](../${imagePath})\n\n` : '';
    const firstLineEnd = markdown.indexOf('\n');
    files[`entries/${basename}.md`] = strToU8(
      firstLineEnd >= 0
        ? `${markdown.slice(0, firstLineEnd + 1)}\n${cover}${markdown.slice(firstLineEnd + 1)}`
        : markdown,
    );
  }
  const readme = [
    `# ${archive.universe.name}`,
    '',
    archive.universe.description,
    '',
    `This readable export contains ${active.length} active entries and their available cover images.`,
    'For a complete restorable backup, including archived entries and revision history, export JSON from MYTHOS CODEX.',
    ...(omitted.length ? ['', `Some bundled images could not be included: ${omitted.join(', ')}.`] : []),
    '',
  ].join('\n');
  files['README.md'] = strToU8(readme);
  return new Promise((resolve, reject) => {
    zip(files, { level: 6 }, (error, result) => (error ? reject(error) : resolve(result)));
  });
}
