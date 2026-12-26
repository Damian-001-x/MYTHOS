import { z } from 'zod';
import { cloudClient, CloudConflictError } from './cloud';
import { sharedArchiveSchema } from './sharing';

const catalogItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(120),
  description: z.string().max(500),
  entry_count: z.number().int().min(1).max(100),
  published_at: z.string(),
  updated_at: z.string(),
});
const publicationSchema = catalogItemSchema.extend({ version: z.string().uuid() });
const publicationStateSchema = z
  .object({ version: z.string().uuid().nullable(), publication: catalogItemSchema.nullable() })
  .refine((state) => !state.publication || !!state.version);
const catalogSchema = z.object({ items: z.array(catalogItemSchema).max(20), has_more: z.boolean() });
const publicArchiveSchema = sharedArchiveSchema.extend({ description: z.string().max(500) });
export type Publication = z.infer<typeof publicationSchema>;
export type PublicCatalogPage = z.infer<typeof catalogSchema>;
export type PublicArchive = z.infer<typeof publicArchiveSchema>;

function client() {
  if (!cloudClient) throw new Error('Public publishing is not configured for this deployment.');
  return cloudClient;
}

export async function getMyPublication(
  universeId: string,
): Promise<{ version: string | null; publication: Publication | null }> {
  const { data, error } = await client().rpc('mythos_my_publication', { p_universe_id: universeId });
  if (error) throw new Error(error.message);
  const state = publicationStateSchema.parse(data);
  return {
    version: state.version,
    publication: state.publication && state.version ? { ...state.publication, version: state.version } : null,
  };
}

export async function publishUniverse(
  universeId: string,
  revision: number,
  publicationVersion: string | null,
  title: string,
  description: string,
  entryIds: string[],
  includeImages: boolean,
): Promise<Publication> {
  const { data, error } = await client().rpc('mythos_publish_universe', {
    p_universe_id: universeId,
    p_expected_revision: revision,
    p_expected_publication_version: publicationVersion,
    p_title: title,
    p_description: description,
    p_entry_ids: entryIds,
    p_include_images: includeImages,
  });
  if (error) {
    if (error.message.includes('PUBLICATION_CONFLICT'))
      throw new Error(
        'The public page changed elsewhere. Refresh its status and review the selection again.',
      );
    if (error.code === '40001' || error.message.includes('VERSION_CONFLICT')) throw new CloudConflictError();
    throw new Error(error.message);
  }
  return publicationSchema.parse(data);
}

export async function unpublishUniverse(id: string, version: string): Promise<string> {
  const { data, error } = await client().rpc('mythos_unpublish_universe', {
    p_id: id,
    p_expected_version: version,
  });
  if (error) {
    if (error.message.includes('PUBLICATION_CONFLICT'))
      throw new Error(
        'The public page changed elsewhere. Refresh its status and review it before unpublishing.',
      );
    throw new Error(error.message);
  }
  return z.string().uuid().parse(data);
}

export async function searchPublications(query: string, offset: number): Promise<PublicCatalogPage> {
  const { data, error } = await client().rpc('mythos_search_publications', {
    p_query: query,
    p_offset: offset,
  });
  if (error) throw new Error('Could not load public universes. Check your connection and try again.');
  return catalogSchema.parse(data);
}

export async function readPublication(id: string): Promise<PublicArchive | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const { data, error } = await client().rpc('mythos_read_publication', { p_id: id });
  if (error) throw new Error('Could not load this public universe. Check your connection and try again.');
  return data === null ? null : publicArchiveSchema.parse(data);
}

export function publicationUrl(id: string): string {
  return `${window.location.origin}${window.location.pathname}#public/${id}`;
}
