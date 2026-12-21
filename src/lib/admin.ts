import { z } from 'zod';
import { cloudClient } from './cloud';

const nonnegative = z.number().int().nonnegative().safe();
const adminOverviewSchema = z.object({
  generated_at: z.string(),
  accounts: nonnegative,
  confirmed_accounts: nonnegative,
  universes: nonnegative,
  entries: nonnegative,
  updates_24h: nonnegative,
  active_shares: nonnegative,
  expired_shares: nonnegative,
  ai_enabled: z.boolean(),
  ai_requests_today: nonnegative,
  recent_accounts: z.array(
    z.object({
      email: z.string().nullable(),
      created_at: z.string().nullable(),
      confirmed: z.boolean(),
      last_sign_in_at: z.string().nullable(),
    }),
  ),
  recent_actions: z.array(z.object({ action: z.string(), affected: nonnegative, created_at: z.string() })),
});
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export async function checkAdminAccess(): Promise<boolean> {
  if (!cloudClient) return false;
  const { data, error } = await cloudClient.rpc('mythos_is_super_admin');
  if (error) throw new Error('Could not verify administrator access.');
  return data === true;
}

export async function readAdminOverview(): Promise<AdminOverview> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_overview');
  if (error) throw new Error('Could not load the administrative snapshot. Access may have changed.');
  return adminOverviewSchema.parse(data);
}

export async function cleanupExpiredShares(): Promise<number> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_cleanup_expired_shares');
  if (error) throw new Error('Could not remove expired links. Access may have changed.');
  return nonnegative.parse(data);
}

export async function setAiEnabled(enabled: boolean): Promise<boolean> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_set_ai_enabled', { p_enabled: enabled });
  if (error) throw new Error('Could not update AI access. Access may have changed.');
  return z.boolean().parse(data);
}

// Only aggregate counts are eligible for the AI operations review. Account
// emails, private lore, share tokens, and the audit roster are excluded.
export function aggregateForAssistant(overview: AdminOverview): string {
  return JSON.stringify(
    {
      generated_at: overview.generated_at,
      accounts: overview.accounts,
      confirmed_accounts: overview.confirmed_accounts,
      universes: overview.universes,
      entries: overview.entries,
      universes_updated_last_24h: overview.updates_24h,
      active_shares: overview.active_shares,
      expired_shares: overview.expired_shares,
      ai_enabled: overview.ai_enabled,
      ai_requests_today: overview.ai_requests_today,
      ai_daily_limit: 100,
    },
    null,
    2,
  );
}
