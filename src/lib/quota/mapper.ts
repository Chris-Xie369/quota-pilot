import type { Account, AppSetting, QuotaPool } from "@prisma/client";
import type {
  AccountDto,
  AccountSyncStatus,
  AppSettingDto,
  PlanTier,
  PoolCategory,
  PoolLayer,
  PoolMode,
  QuotaPoolDto,
  QuotaStatus,
  ResetType,
  UpdateSource,
} from "@/types/quota";

export type AccountWithPools = Account & { pools: QuotaPool[] };

export function parseEcosystemTags(jsonStr: string | null | undefined): string[] {
  if (!jsonStr) return [];
  try {
    const parsed: unknown = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
  } catch {
    return [];
  }
}

export function mapPoolToDto(pool: QuotaPool): QuotaPoolDto {
  return {
    id: pool.id,
    accountId: pool.accountId,
    category: pool.category as PoolCategory,
    layer: pool.layer as PoolLayer,
    enabled: pool.enabled,
    name: pool.name,
    poolKey: pool.poolKey,
    mode: pool.mode as PoolMode,
    status: (pool.status as QuotaStatus | null) ?? null,
    percentage: pool.percentage ?? null,
    remainingValue: pool.remainingValue ?? null,
    totalValue: pool.totalValue ?? null,
    unit: pool.unit ?? null,
    quickStep: pool.quickStep ?? null,
    quickStepSecondary: pool.quickStepSecondary ?? null,
    resetType: pool.resetType as ResetType,
    cooldownHours: pool.cooldownHours ?? null,
    dailyResetTime: pool.dailyResetTime ?? null,
    resetDayOfMonth: pool.resetDayOfMonth ?? null,
    windowHours: pool.windowHours ?? null,
    windowLabel: pool.windowLabel ?? null,
    nextResetAt: pool.nextResetAt ? pool.nextResetAt.toISOString() : null,
    alertDaysBeforeReset: pool.alertDaysBeforeReset,
    alertDismissedCycle: pool.alertDismissedCycle ?? null,
    sortOrder: pool.sortOrder,
    lastUpdatedBy: pool.lastUpdatedBy as UpdateSource,
    updatedAt: pool.updatedAt.toISOString(),
  };
}

export function mapAccountToDto(account: AccountWithPools): AccountDto {
  return {
    id: account.id,
    accountKey: account.accountKey ?? null,
    name: account.name,
    emailHint: account.emailHint ?? null,
    chromeProfile: account.chromeProfile ?? null,
    colorTag: account.colorTag,
    planTier: account.planTier as PlanTier,
    ecosystemTags: parseEcosystemTags(account.ecosystemTagsJson),
    billingDay: account.billingDay ?? null,
    renewalDate: account.renewalDate ?? null,
    expiryDate: account.expiryDate ?? null,
    monthlyCost: account.monthlyCost ?? null,
    currency: account.currency ?? null,
    billingProvider: account.billingProvider ?? null,
    billingAlertDismissedCycle: account.billingAlertDismissedCycle ?? null,
    lastSyncedAt: account.lastSyncedAt ? account.lastSyncedAt.toISOString() : null,
    syncStatus: (account.syncStatus as AccountSyncStatus) ?? "manual",
    lastSyncError: account.lastSyncError ?? null,
    sortOrder: account.sortOrder,
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
    pools: [...account.pools]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(mapPoolToDto),
  };
}

export function mapSettingToDto(setting: AppSetting): AppSettingDto {
  return {
    id: setting.id,
    defaultResetAlertDays: setting.defaultResetAlertDays,
    billingAlertDays: setting.billingAlertDays,
    expiringSoonHours: setting.expiringSoonHours,
    updatedAt: setting.updatedAt.toISOString(),
  };
}
