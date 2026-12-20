import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { workspaceSchema, type Workspace } from './archive';

const serviceUrl = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Only the publishable browser key belongs here. Never ship a service-role or secret key.
function configureClient(): SupabaseClient | null {
  if (!serviceUrl || !publishableKey) return null;
  try {
    const url = new URL(serviceUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !publishableKey.startsWith('sb_publishable_')
    ) {
      return null;
    }
    return createClient(url.origin, publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  } catch {
    return null;
  }
}

export const cloudClient = configureClient();

const cloudIdentitySchema = z.object({
  id: z.string().uuid(),
  revision: z.number().int().positive().safe(),
});
const cloudListSchema = z.array(
  cloudIdentitySchema.extend({
    name: z.string(),
    updated_at: z.string(),
  }),
);
export type CloudUniverse = z.infer<typeof cloudListSchema>[number];
export type CloudIdentity = z.infer<typeof cloudIdentitySchema>;

export class CloudConflictError extends Error {
  constructor() {
    super('A newer cloud version exists. Your local changes have not been overwritten.');
    this.name = 'CloudConflictError';
  }
}

function client(): SupabaseClient {
  if (!cloudClient) throw new Error('Cloud sync is not configured for this deployment.');
  return cloudClient;
}

export async function listCloudUniverses(): Promise<CloudUniverse[]> {
  const { data, error } = await client()
    .from('mythos_universes')
    .select('id,name,revision,updated_at')
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return cloudListSchema.parse(data);
}

export async function readCloudUniverse(id: string): Promise<CloudIdentity & { workspace: Workspace }> {
  const { data, error } = await client().rpc('mythos_read_universe', { p_id: id });
  if (error) throw new Error(error.message);
  return cloudIdentitySchema.extend({ workspace: workspaceSchema }).parse(data);
}

export async function deleteCloudUniverse(id: string, expectedRevision: number): Promise<void> {
  const { error } = await client().rpc('mythos_delete_universe', {
    p_id: id,
    p_expected_revision: expectedRevision,
  });
  if (error) {
    if (error.code === '40001' || error.message.includes('VERSION_CONFLICT')) throw new CloudConflictError();
    throw new Error(error.message);
  }
}

export async function saveCloudUniverse(
  id: string | null,
  expectedRevision: number | null,
  workspace: Workspace,
): Promise<CloudIdentity> {
  const validWorkspace = workspaceSchema.parse(workspace);
  const { data, error } = await client().rpc('mythos_save_universe', {
    p_id: id,
    p_expected_revision: expectedRevision,
    p_workspace: validWorkspace,
  });
  if (error) {
    if (error.code === '40001' || error.message.includes('VERSION_CONFLICT')) throw new CloudConflictError();
    throw new Error(error.message);
  }
  return cloudIdentitySchema.parse(data);
}
