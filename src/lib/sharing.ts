import { z } from 'zod';
import { snapshotSchema } from './archive';
import { cloudClient, CloudConflictError } from './cloud';

const shareInfoSchema = z.object({
  id: z.string().uuid(),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  entry_count: z.number().int().min(1).max(100),
});
export const sharedArchiveSchema = z.object({
  name: z.string().min(1).max(120),
  entries: z
    .array(snapshotSchema.extend({ id: z.string().min(1).max(200) }))
    .min(1)
    .max(100),
});
export type ShareInfo = z.infer<typeof shareInfoSchema>;
export type SharedArchive = z.infer<typeof sharedArchiveSchema>;

function client() {
  if (!cloudClient) throw new Error('Cloud sharing is not configured for this deployment.');
  return cloudClient;
}

export async function listShares(universeId: string): Promise<ShareInfo[]> {
  const { data, error } = await client().rpc('mythos_list_shares', { p_universe_id: universeId });
  if (error) throw new Error(error.message);
  return z.array(shareInfoSchema).parse(data);
}

export async function createShare(
  universeId: string,
  revision: number,
  entryIds: string[],
  includeImages: boolean,
  expiryDays: number,
): Promise<ShareInfo> {
  const { data, error } = await client().rpc('mythos_create_share', {
    p_universe_id: universeId,
    p_expected_revision: revision,
    p_entry_ids: entryIds,
    p_include_images: includeImages,
    p_expiry_days: expiryDays,
  });
  if (error) {
    if (error.code === '40001' || error.message.includes('VERSION_CONFLICT')) throw new CloudConflictError();
    throw new Error(error.message);
  }
  return shareInfoSchema.parse(data);
}

export async function revokeShare(id: string): Promise<void> {
  const { error } = await client().rpc('mythos_revoke_share', { p_id: id });
  if (error) throw new Error(error.message);
}

export async function readShare(id: string): Promise<SharedArchive | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const { data, error } = await client().rpc('mythos_read_share', { p_id: id });
  if (error) throw new Error('Could not load this shared archive. Check your connection and try again.');
  return data === null ? null : sharedArchiveSchema.parse(data);
}

/** The bearer token is in the fragment, so it is not sent in requests to the hosting server. */
export function shareUrl(id: string): string {
  return `${window.location.origin}${window.location.pathname}#share/${id}`;
}
