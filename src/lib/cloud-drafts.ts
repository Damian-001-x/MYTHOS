import { z } from 'zod';
import { cloudClient } from './cloud';
import { draftSchema, type EditorDraft } from './drafts';

const cloudDraftSchema = z.object({
  id: z.string().uuid(),
  title: z.string().max(120),
  created_at: z.string(),
  source_saved_at: z.string().datetime(),
});
export type CloudDraft = z.infer<typeof cloudDraftSchema>;

function client() {
  if (!cloudClient) throw new Error('Cloud draft recovery is not configured for this deployment.');
  return cloudClient;
}

// The server binds each call to the account visible when the user chose it.
export async function saveCloudDraft(expectedUser: string, draft: EditorDraft): Promise<CloudDraft> {
  const { data, error } = await client().rpc('mythos_save_cloud_draft', {
    p_expected_user: expectedUser,
    p_document: draftSchema.parse(draft),
  });
  if (error) throw new Error(error.message);
  return cloudDraftSchema.parse(data);
}

export async function listCloudDrafts(expectedUser: string): Promise<CloudDraft[]> {
  const { data, error } = await client().rpc('mythos_list_cloud_drafts', { p_expected_user: expectedUser });
  if (error) throw new Error(error.message);
  return z.array(cloudDraftSchema).max(20).parse(data);
}

export async function readCloudDraft(expectedUser: string, id: string): Promise<EditorDraft | null> {
  const { data, error } = await client().rpc('mythos_read_cloud_draft', {
    p_expected_user: expectedUser,
    p_id: id,
  });
  if (error) throw new Error(error.message);
  if (data === null) return null;
  const parsed = draftSchema.safeParse(data);
  if (!parsed.success) throw new Error('This recovery copy could not be read. It has not been deleted.');
  return parsed.data;
}

export async function deleteCloudDraft(expectedUser: string, id: string): Promise<void> {
  const { error } = await client().rpc('mythos_delete_cloud_draft', {
    p_expected_user: expectedUser,
    p_id: id,
  });
  if (error) throw new Error(error.message);
}
