import { z } from 'zod';
import { cloudClient } from './cloud';
import type { AiProvider } from './assistant';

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
  ai_account_limit: z.number().int().min(1).max(10),
  ai_global_limit: z.number().int().min(1).max(100),
  ai_providers: z.object({ gemini: z.boolean(), openai: z.boolean(), anthropic: z.boolean() }),
  ai_usage_history: z
    .array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), requests: nonnegative }))
    .max(7),
  recent_accounts: z.array(
    z.object({
      email: z.string().nullable(),
      created_at: z.string().nullable(),
      confirmed: z.boolean(),
      last_sign_in_at: z.string().nullable(),
    }),
  ),
  recent_actions: z.array(
    z.object({
      action: z.string(),
      affected: nonnegative,
      created_at: z.string(),
      details: z
        .object({
          provider: z.enum(['gemini', 'openai', 'anthropic']).optional(),
          account_limit: nonnegative.optional(),
          global_limit: nonnegative.optional(),
        })
        .default({}),
    }),
  ),
});
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

const slotSchema = z.object({
  has_key: z.boolean(),
  model: z.string().max(100).nullable(),
  alternate_model: z.string().max(100).nullable(),
  updated_at: z.string().max(64).nullable(),
});
const slotsSchema = z.object({ gemini: slotSchema, openai: slotSchema, anthropic: slotSchema });
export type AiSlotStatus = z.infer<typeof slotSchema>;
export type AiSlots = z.infer<typeof slotsSchema>;

export async function readAiSlots(): Promise<AiSlots> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_ai_slot_status');
  if (error) throw new Error('Could not load provider slots. The database may need an update.');
  const parsed = slotsSchema.safeParse(data);
  if (!parsed.success) throw new Error('Provider slot status could not be verified.');
  return parsed.data;
}

export async function saveAiSlot(
  provider: AiProvider,
  apiKey: string | null,
  model: string,
  alternateModel: string | null,
): Promise<void> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_save_ai_slot', {
    p_provider: provider,
    p_api_key: apiKey,
    p_model: model,
    p_alternate_model: alternateModel,
  });
  // Never display raw database errors: an upstream error could contain input.
  if (error || data?.provider !== provider || data?.has_key !== true) {
    throw new Error('Could not save the provider slot. Check the model and your administrator access.');
  }
}

export async function removeAiSlot(provider: AiProvider): Promise<void> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_remove_ai_slot', { p_provider: provider });
  if (error || typeof data !== 'boolean') {
    throw new Error('Could not remove the provider slot. Check your administrator access.');
  }
}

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
  const parsed = adminOverviewSchema.safeParse(data);
  if (!parsed.success)
    throw new Error('The administrative snapshot is unavailable or needs a database update.');
  return parsed.data;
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

export async function setAiProviderEnabled(provider: AiProvider, enabled: boolean): Promise<boolean> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_set_ai_provider', {
    p_provider: provider,
    p_enabled: enabled,
  });
  if (error) throw new Error('Could not update provider access. Access may have changed.');
  return z.boolean().parse(data);
}

export async function setAiLimits(accountLimit: number, globalLimit: number): Promise<void> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_set_ai_limits', {
    p_account_limit: accountLimit,
    p_global_limit: globalLimit,
  });
  if (error) throw new Error('Could not update AI limits. Access may have changed.');
  const parsed = z.object({ account_limit: nonnegative, global_limit: nonnegative }).safeParse(data);
  if (
    !parsed.success ||
    parsed.data.account_limit !== accountLimit ||
    parsed.data.global_limit !== globalLimit
  ) {
    throw new Error('Could not verify the updated AI limits. Refresh the snapshot.');
  }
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
      ai_daily_limit: overview.ai_global_limit,
      ai_account_limit: overview.ai_account_limit,
      ai_providers: overview.ai_providers,
      ai_usage_history: overview.ai_usage_history,
    },
    null,
    2,
  );
}

const adminAccountSchema = z.object({
  id: z.string().uuid(),
  email: z.string().max(320).nullable(),
  created_at: z.string().max(64).nullable(),
  confirmed: z.boolean(),
  last_sign_in_at: z.string().max(64).nullable(),
  suspended: z.boolean(),
  banned_until: z.string().max(64).nullable(),
  protected: z.boolean(),
  ban_source: z.enum(['none', 'console', 'external', 'changed']),
});
const accountPageSchema = z.object({ items: z.array(adminAccountSchema).max(25), has_more: z.boolean() });
export type AdminAccount = z.infer<typeof adminAccountSchema>;
export type AccountStatus = 'all' | 'confirmed' | 'unconfirmed' | 'suspended';

export async function searchAdminAccounts(query: string, status: AccountStatus, offset: number) {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_search_accounts', {
    p_query: query,
    p_status: status,
    p_offset: offset,
  });
  if (error) throw new Error('Could not search accounts. Administrator access may have changed.');
  const parsed = accountPageSchema.safeParse(data);
  if (!parsed.success) throw new Error('Account search needs a database update.');
  return parsed.data;
}

export async function setAccountSuspended(account: AdminAccount, suspended: boolean) {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_set_account_suspended', {
    p_user_id: account.id,
    p_expected_email: account.email,
    p_suspended: suspended,
  });
  if (error?.code === '40001') {
    throw new Error('This account or ban changed elsewhere. Refresh and review it before acting.');
  }
  if (error) throw new Error('Could not update this account. Administrator access may have changed.');
  const parsed = z
    .object({ changed: z.boolean(), suspended: z.boolean(), banned_until: z.string().max(64).nullable() })
    .safeParse(data);
  if (!parsed.success || parsed.data.suspended !== suspended) {
    throw new Error('Could not verify the account update. Refresh and review its status.');
  }
  return parsed.data;
}

export async function releaseSuspensionRecord(account: AdminAccount): Promise<void> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_release_suspension_record', {
    p_user_id: account.id,
    p_expected_email: account.email,
  });
  if (error?.code === '40001') {
    throw new Error('This account or ban changed elsewhere. Refresh and review it before acting.');
  }
  if (error || data !== true) {
    throw new Error('Could not release the console record. Administrator access may have changed.');
  }
}

const diagnosticsSchema = z.object({
  generated_at: z.string().max(64),
  suspended_accounts: nonnegative,
  recent_signins: nonnegative,
  revisions: nonnegative,
  saved_views: nonnegative,
  shares_expiring_7d: nonnegative,
  stale_ai_user_rows: nonnegative,
  stale_ai_day_rows: nonnegative,
  archive_storage_bytes: nonnegative,
  history: z
    .array(
      z.object({
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        accounts: nonnegative,
        archives: nonnegative,
        ai_claims: nonnegative,
      }),
    )
    .length(14),
});
export type AdminDiagnostics = z.infer<typeof diagnosticsSchema>;

export async function readAdminDiagnostics(): Promise<AdminDiagnostics> {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_diagnostics');
  if (error) throw new Error('Could not load diagnostics. Administrator access may have changed.');
  const parsed = diagnosticsSchema.safeParse(data);
  if (!parsed.success) throw new Error('Diagnostics need a database update.');
  return parsed.data;
}

export async function cleanupStaleAiUsage() {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_cleanup_stale_ai_usage');
  if (error) throw new Error('Could not clean up old AI usage metadata. Access may have changed.');
  const parsed = z.object({ user_rows: nonnegative, day_rows: nonnegative }).safeParse(data);
  if (!parsed.success) throw new Error('Could not verify the cleanup result. Refresh diagnostics.');
  return parsed.data;
}

const auditItemSchema = z.object({
  id: nonnegative.positive(),
  action: z.string().max(100),
  affected: nonnegative,
  created_at: z.string().max(64),
  actor_email: z.string().max(320).nullable(),
  target_user_id: z.string().uuid().nullable(),
  target_email: z.string().max(320).nullable(),
  details: z.object({
    provider: z.enum(['gemini', 'openai', 'anthropic']).optional(),
    account_limit: nonnegative.optional(),
    global_limit: nonnegative.optional(),
    user_rows: nonnegative.optional(),
    day_rows: nonnegative.optional(),
  }),
});
const auditPageSchema = z.object({
  items: z.array(auditItemSchema).max(25),
  next_before: nonnegative.positive().nullable(),
});
export type AdminAuditItem = z.infer<typeof auditItemSchema>;
export type AuditCategory = 'all' | 'accounts' | 'maintenance' | 'ai';

export async function readAdminAudit(before: number | null, category: AuditCategory) {
  if (!cloudClient) throw new Error('Cloud services are not configured.');
  const { data, error } = await cloudClient.rpc('mythos_admin_audit_history', {
    p_before: before,
    p_category: category,
  });
  if (error) throw new Error('Could not load audit history. Administrator access may have changed.');
  const parsed = auditPageSchema.safeParse(data);
  if (!parsed.success) throw new Error('Audit history needs a database update.');
  return parsed.data;
}
