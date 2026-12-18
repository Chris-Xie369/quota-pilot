import type { Prisma, PrismaClient, QuotaPool } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { mapAccountToDto } from "@/lib/quota/mapper";
import {
  clampPercentage,
  percentageToStatus,
  statusToPercentage,
} from "@/lib/quota/pace";
import {
  applyDueResets,
  computeCooldownReset,
  computeInitialNextResetAt,
  getAppTimeZone,
} from "@/lib/quota/reset-engine";
import { buildCoreTemplatePools } from "@/lib/templates/plan-presets";
import type {
  SyncSnapshotInput,
  syncQuotaBatchSchema,
} from "@/lib/validators";
import type {
  AccountDto,
  PlanTier,
  PoolCategory,
  PoolLayer,
  PoolMode,
  QuotaStatus,
  ResetType,
  UpdateSource,
} from "@/types/quota";

export type SyncQuotaBatchInput = z.infer<typeof syncQuotaBatchSchema>;
export type { SyncSnapshotInput };

export class SnapshotSyncValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SnapshotSyncValidationError";
    this.code = code;
  }
}

const DEFAULT_COLOR_CYCLE = [
  "#3B82F6",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
  "#06B6D4",
];

type SyncPoolPatchInput = {
  id?: string;
  poolKey: string;
  category?: PoolCategory;
  layer?: PoolLayer;
  enabled?: boolean;
  name?: string;
  mode?: PoolMode;
  status?: QuotaStatus | null;
  percentage?: number | null;
  remainingValue?: number | null;
  totalValue?: number | null;
  unit?: string | null;
  quickStep?: number | null;
  quickStepSecondary?: number | null;
  resetType?: ResetType;
  cooldownHours?: number | null;
  dailyResetTime?: string | null;
  resetDayOfMonth?: number | null;
  windowHours?: number | null;
  windowLabel?: string | null;
  nextResetAt?: string | null;
  alertDaysBeforeReset?: number;
  alertDismissedCycle?: string | null;
  sortOrder?: number;
  lastUpdatedBy?: UpdateSource;
};

export function computeSyncNextResetAt(params: {
  explicitNextResetAt?: string | null;
  status?: QuotaStatus;
  resetType: ResetType;
  cooldownHours: number | null;
  dailyResetTime: string | null;
  resetDayOfMonth: number | null;
  existingNextResetAt: Date | null;
  now: Date;
  timeZone: string;
}): Date | null | undefined {
  if (params.explicitNextResetAt !== undefined) {
    return params.explicitNextResetAt ? new Date(params.explicitNextResetAt) : null;
  }
  if (params.status === "limited") {
    if (params.resetType === "rolling_cooldown") {
      return computeCooldownReset(params.cooldownHours, params.now);
    }
    if (
      (params.resetType === "daily" || params.resetType === "monthly_day") &&
      (!params.existingNextResetAt ||
        params.existingNextResetAt.getTime() <= params.now.getTime())
    ) {
      return computeInitialNextResetAt(
        {
          resetType: params.resetType,
          dailyResetTime: params.dailyResetTime,
          resetDayOfMonth: params.resetDayOfMonth,
        },
        params.now,
        params.timeZone,
      );
    }
  } else if (
    params.status === "full" &&
    params.resetType === "rolling_cooldown"
  ) {
    return null;
  }
  return undefined;
}

async function upsertSyncPool(
  tx: Prisma.TransactionClient,
  params: {
    accountId: string;
    currentPool: QuotaPool | undefined;
    poolInput: SyncPoolPatchInput;
    fallbackSortOrder: number;
    forceEnabled: boolean;
    defaultLastUpdatedBy: UpdateSource;
    now: Date;
    timeZone: string;
  },
): Promise<void> {
  const {
    accountId,
    currentPool,
    poolInput,
    fallbackSortOrder,
    forceEnabled,
    defaultLastUpdatedBy,
    now,
    timeZone,
  } = params;

  if (currentPool) {
    const mode = (poolInput.mode ?? currentPool.mode) as PoolMode;
    let nextStatus: QuotaStatus | null | undefined = poolInput.status;
    let nextPercentage: number | null | undefined =
      poolInput.percentage != null
        ? clampPercentage(poolInput.percentage)
        : poolInput.percentage;

    if (mode === "status") {
      if (nextPercentage != null && nextStatus == null) {
        nextStatus = percentageToStatus(nextPercentage);
      } else if (nextStatus != null && nextPercentage == null) {
        nextPercentage = statusToPercentage(nextStatus);
      }
    } else {
      const effRem = poolInput.remainingValue ?? currentPool.remainingValue ?? 0;
      const effTotal = poolInput.totalValue ?? currentPool.totalValue ?? 0;
      if (effTotal > 0 && nextPercentage == null) {
        nextPercentage = clampPercentage((effRem / effTotal) * 100);
      }
    }

    const resetType = (poolInput.resetType ?? currentPool.resetType) as ResetType;
    const nextResetAt = computeSyncNextResetAt({
      explicitNextResetAt: poolInput.nextResetAt,
      status: nextStatus ?? undefined,
      resetType,
      cooldownHours: poolInput.cooldownHours ?? currentPool.cooldownHours,
      dailyResetTime: poolInput.dailyResetTime ?? currentPool.dailyResetTime,
      resetDayOfMonth: poolInput.resetDayOfMonth ?? currentPool.resetDayOfMonth,
      existingNextResetAt: currentPool.nextResetAt,
      now,
      timeZone,
    });

    await tx.quotaPool.update({
      where: { id: currentPool.id },
      data: {
        ...(poolInput.name !== undefined ? { name: poolInput.name } : {}),
        ...(poolInput.category !== undefined
          ? { category: poolInput.category }
          : {}),
        ...(poolInput.layer !== undefined ? { layer: poolInput.layer } : {}),
        ...(poolInput.mode !== undefined ? { mode: poolInput.mode } : {}),
        ...(nextStatus !== undefined ? { status: nextStatus } : {}),
        ...(nextPercentage !== undefined ? { percentage: nextPercentage } : {}),
        ...(poolInput.remainingValue !== undefined
          ? {
              remainingValue:
                poolInput.remainingValue !== null
                  ? Math.max(0, Number(poolInput.remainingValue.toFixed(4)))
                  : null,
            }
          : {}),
        ...(poolInput.totalValue !== undefined
          ? { totalValue: poolInput.totalValue }
          : {}),
        ...(poolInput.unit !== undefined ? { unit: poolInput.unit } : {}),
        ...(poolInput.quickStep !== undefined
          ? { quickStep: poolInput.quickStep }
          : {}),
        ...(poolInput.quickStepSecondary !== undefined
          ? { quickStepSecondary: poolInput.quickStepSecondary }
          : {}),
        ...(poolInput.resetType !== undefined
          ? { resetType: poolInput.resetType }
          : {}),
        ...(poolInput.cooldownHours !== undefined
          ? { cooldownHours: poolInput.cooldownHours }
          : {}),
        ...(poolInput.dailyResetTime !== undefined
          ? { dailyResetTime: poolInput.dailyResetTime }
          : {}),
        ...(poolInput.resetDayOfMonth !== undefined
          ? { resetDayOfMonth: poolInput.resetDayOfMonth }
          : {}),
        ...(poolInput.windowHours !== undefined
          ? { windowHours: poolInput.windowHours }
          : {}),
        ...(poolInput.windowLabel !== undefined
          ? { windowLabel: poolInput.windowLabel }
          : {}),
        ...(poolInput.alertDaysBeforeReset !== undefined
          ? { alertDaysBeforeReset: poolInput.alertDaysBeforeReset }
          : {}),
        ...(poolInput.alertDismissedCycle !== undefined
          ? { alertDismissedCycle: poolInput.alertDismissedCycle }
          : {}),
        ...(poolInput.sortOrder !== undefined
          ? { sortOrder: poolInput.sortOrder }
          : {}),
        ...(nextResetAt !== undefined ? { nextResetAt } : {}),
        enabled: forceEnabled ? true : (poolInput.enabled ?? currentPool.enabled),
        lastUpdatedBy: poolInput.lastUpdatedBy ?? defaultLastUpdatedBy,
      },
    });
    return;
  }

  const inferredMode: PoolMode =
    poolInput.mode ??
    (poolInput.remainingValue != null || poolInput.totalValue != null
      ? "numeric"
      : "status");
  const resetType: ResetType =
    poolInput.resetType ??
    (inferredMode === "numeric" ? "monthly_day" : "rolling_cooldown");

  let status = poolInput.status ?? undefined;
  let percentage =
    poolInput.percentage != null
      ? clampPercentage(poolInput.percentage)
      : undefined;

  if (inferredMode === "status") {
    if (percentage !== undefined && status === undefined) {
      status = percentageToStatus(percentage);
    } else if (status !== undefined && percentage === undefined) {
      percentage = statusToPercentage(status);
    } else if (status === undefined && percentage === undefined) {
      status = "full";
      percentage = 100;
    }
  } else {
    const rem = poolInput.remainingValue ?? poolInput.totalValue ?? 0;
    const tot = poolInput.totalValue ?? 0;
    if (tot > 0 && percentage === undefined) {
      percentage = clampPercentage((rem / tot) * 100);
    }
  }

  const nextResetAt = computeSyncNextResetAt({
    explicitNextResetAt: poolInput.nextResetAt,
    status,
    resetType,
    cooldownHours: poolInput.cooldownHours ?? 5,
    dailyResetTime: poolInput.dailyResetTime ?? "00:00",
    resetDayOfMonth: poolInput.resetDayOfMonth ?? 1,
    existingNextResetAt: null,
    now,
    timeZone,
  });

  await tx.quotaPool.create({
    data: {
      ...(poolInput.id ? { id: poolInput.id } : {}),
      accountId,
      category: poolInput.category ?? "custom",
      layer: poolInput.layer ?? "core",
      enabled: forceEnabled ? true : (poolInput.enabled ?? true),
      name: poolInput.name ?? poolInput.poolKey,
      poolKey: poolInput.poolKey,
      mode: inferredMode,
      status: inferredMode === "status" ? (status ?? "full") : null,
      percentage: percentage ?? null,
      remainingValue:
        inferredMode === "numeric" ? (poolInput.remainingValue ?? null) : null,
      totalValue:
        inferredMode === "numeric"
          ? (poolInput.totalValue ?? null)
          : null,
      unit: poolInput.unit ?? null,
      quickStep: poolInput.quickStep ?? null,
      quickStepSecondary: poolInput.quickStepSecondary ?? null,
      resetType,
      cooldownHours: poolInput.cooldownHours ?? null,
      dailyResetTime: poolInput.dailyResetTime ?? null,
      resetDayOfMonth: poolInput.resetDayOfMonth ?? null,
      windowHours: poolInput.windowHours ?? null,
      windowLabel: poolInput.windowLabel ?? null,
      nextResetAt:
        nextResetAt !== undefined
          ? nextResetAt
          : computeInitialNextResetAt(
              {
                resetType,
                dailyResetTime: poolInput.dailyResetTime,
                resetDayOfMonth: poolInput.resetDayOfMonth,
              },
              now,
              timeZone,
            ),
      alertDaysBeforeReset:
        poolInput.alertDaysBeforeReset ?? (resetType === "monthly_day" || /^(cloud_grant_|colab_expiry_)/.test(poolInput.poolKey) ? 5 : 0),
      alertDismissedCycle: poolInput.alertDismissedCycle ?? null,
      sortOrder: poolInput.sortOrder ?? fallbackSortOrder,
      lastUpdatedBy: poolInput.lastUpdatedBy ?? defaultLastUpdatedBy,
    },
  });
}

/**
 * Persist a V2 batch sync payload into the database via transactional upsert.
 * Preserves user-customized account names, color tags, ecosystem tags, and ordering.
 */
export async function applyBatchSyncToDatabase(
  input: SyncQuotaBatchInput,
  options?: {
    db?: PrismaClient;
    accountIdHint?: string | null;
    now?: Date;
    timeZone?: string;
  },
): Promise<{ created: boolean; poolsSynced: number; account: AccountDto }> {
  const db = options?.db ?? prisma;
  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone ?? getAppTimeZone();
  const normalizedKey = input.accountKey.trim().toLowerCase();
  const agyOnly = input.source === "agy_cli";
  if (agyOnly) {
    const hint = input.account?.emailHint?.trim().toLowerCase();
    if ((!options?.accountIdHint && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedKey)) ||
        (hint && hint !== normalizedKey)) {
      throw new Error("Antigravity 账号身份不一致");
    }
    if (!input.pools.length) throw new Error("Antigravity 额度为空");
    for (const pool of input.pools) {
      const valid = pool.poolKey === "ag_ai_credits"
        ? pool.category === "credits" && pool.remainingValue !== undefined
        : /^ag_(gemini|claude)(_weekly)?$/.test(pool.poolKey) &&
          pool.category === "antigravity" && pool.percentage !== undefined;
      if (!valid) throw new Error("Antigravity 只能更新自身额度和积分");
    }
    // A CLI refresh cannot supply billing data or establish a Google web login.
    input = {...input, account: normalizedKey.includes("@") ? {emailHint:normalizedKey} : undefined,
      syncError:null};
  }

  await applyDueResets(db, now, timeZone);

  const result = await db.$transaction(
    async (tx) => {
      let existing = null;

      if (options?.accountIdHint) {
        existing = await tx.account.findUnique({
          where: { id: options.accountIdHint },
          include: { pools: true },
        });
        if (agyOnly && !existing) throw new Error("Antigravity 目标账号不存在");
      }

      if (!existing) {
        existing = await tx.account.findUnique({
          where: { accountKey: normalizedKey },
          include: { pools: true },
        });
      }

      if (!existing) {
        const unboundAccounts = await tx.account.findMany({
          where: { accountKey: null },
          include: { pools: true },
        });
        const matches = unboundAccounts.filter(
          (acc) => acc.emailHint?.trim().toLowerCase() === normalizedKey,
        );
        if (agyOnly && matches.length > 1) throw new Error("Antigravity 邮箱匹配多个账号");
        existing = matches[0] ?? null;
      }

      if (agyOnly && existing) {
        const email = existing.accountKey?.includes("@") ? existing.accountKey : existing.emailHint;
        // Only the local collector supplies an explicit target for reports without an email.
        const expected = normalizedKey.includes("@")
          ? email
          : existing.accountKey || email || `account:${existing.id}`;
        if (expected?.trim().toLowerCase() !== normalizedKey) {
          throw new Error("Antigravity 目标账号不一致");
        }
        const savedPools = existing.pools;
        if (input.pools.some(p => savedPools.some(q => q.poolKey === p.poolKey && q.category !== p.category))) {
          throw new Error("Antigravity 额度类型冲突");
        }
      } else if (existing && options?.accountIdHint && normalizedKey.includes("@")) {
        const identity = existing.accountKey?.includes("@") ? existing.accountKey : existing.emailHint;
        if (identity?.includes("@") && identity.trim().toLowerCase() !== normalizedKey) {
          throw new Error("上报邮箱与目标账号不符，已停止写入");
        }
      }
      let created = false;

      if (!existing) {
        created = true;
        const maxAccount = await tx.account.findFirst({
          orderBy: { sortOrder: "desc" },
          select: { sortOrder: true },
        });
        const nextSortOrder = (maxAccount?.sortOrder ?? -1) + 1;
        const colorTag =
          DEFAULT_COLOR_CYCLE[nextSortOrder % DEFAULT_COLOR_CYCLE.length]!;
        const planTier: PlanTier = input.account?.planTier ?? "Custom";
        const defaultName =
          input.account?.defaultName ??
          (normalizedKey.includes("@")
            ? normalizedKey.split("@")[0]!
            : normalizedKey);

        const isAutoCollectorSource =
          input.source === "chrome_extension" ||
          input.source === "local_collector" ||
          input.source === "agy_cli";
        const templatePools = isAutoCollectorSource
          ? []
          : buildCoreTemplatePools(
              planTier,
              input.account?.billingDay,
              now,
              timeZone,
            );
        const incomingKeys = new Set(input.pools.map((p) => p.poolKey));
        const missingTemplates = templatePools.filter(
          (tpl) => !incomingKeys.has(tpl.poolKey),
        );

        existing = await tx.account.create({
          data: {
            accountKey: normalizedKey,
            name: defaultName,
            emailHint: input.account?.emailHint ?? null,
            chromeProfile: input.account?.chromeProfile ?? null,
            colorTag,
            planTier,
            ecosystemTagsJson: "[]",
            renewalDate: input.account?.renewalDate,
            expiryDate: input.account?.expiryDate,
            billingDay: input.account?.billingDay ?? null,
            monthlyCost: input.account?.monthlyCost ?? null,
            currency: input.account?.currency ?? "USD",
            billingProvider: input.account?.billingProvider ?? null,
            lastSyncedAt: !agyOnly && input.syncStatus === "synced" ? now : null,
            syncStatus: agyOnly ? "manual" : input.syncStatus,
            lastSyncError: input.syncError ?? null,
            sortOrder: nextSortOrder,
            pools: {
              create: missingTemplates,
            },
          },
          include: { pools: true },
        });
      } else if (!agyOnly) {
        await tx.account.update({
          where: { id: existing.id },
          data: {
            ...(!existing.accountKey && !normalizedKey.startsWith("account:")
              ? { accountKey: normalizedKey }
              : {}),
            ...(input.account?.emailHint !== undefined
              ? { emailHint: input.account.emailHint }
              : {}),
            ...(input.account?.chromeProfile !== undefined
              ? { chromeProfile: input.account.chromeProfile }
              : {}),
            ...(input.account?.planTier !== undefined
              ? { planTier: input.account.planTier }
              : {}),
            ...(input.account?.billingProvider !== undefined
              ? { billingProvider: input.account.billingProvider }
              : {}),
            ...(input.account?.monthlyCost !== undefined
              ? { monthlyCost: input.account.monthlyCost }
              : {}),
            ...(input.account?.currency !== undefined
              ? { currency: input.account.currency }
              : {}),
            ...(input.account?.renewalDate || input.account?.expiryDate
              ? { renewalDate: input.account.renewalDate ?? null, expiryDate: input.account.expiryDate ?? null }
              : {}),
            ...(input.account?.billingDay !== undefined
              ? { billingDay: input.account.billingDay }
              : {}),
            ...(input.syncStatus === "synced" ? { lastSyncedAt: now } : {}),
            syncStatus: input.syncStatus,
            lastSyncError: input.syncError ?? null,
          },
        });
      }

      const poolByKey = new Map(existing.pools.map((p) => [p.poolKey, p]));
      let maxSort = existing.pools.reduce(
        (m, p) => Math.max(m, p.sortOrder),
        -1,
      );

      for (const poolInput of input.pools) {
        const currentPool = poolByKey.get(poolInput.poolKey);
        if (!currentPool) {
          maxSort += 1;
        }
        await upsertSyncPool(tx, {
          accountId: existing.id,
          currentPool,
          poolInput,
          fallbackSortOrder: maxSort,
          forceEnabled: true,
          defaultLastUpdatedBy: "api",
          now,
          timeZone,
        });
      }

      const finalAccount = await tx.account.findUniqueOrThrow({
        where: { id: existing.id },
        include: {
          pools: {
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          },
        },
      });

      return { created, account: finalAccount };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  return {
    created: result.created,
    poolsSynced: input.pools.length,
    account: mapAccountToDto(result.account),
  };
}

/**
 * Persist a full desktop snapshot into the cloud database.
 * Protects cloud accounts from empty-state corruption unless confirmEmptyPrune is explicitly true.
 */
export async function applySnapshotSyncToDatabase(
  input: SyncSnapshotInput,
  options?: {
    db?: PrismaClient;
    now?: Date;
    timeZone?: string;
  },
): Promise<{
  syncedAccounts: number;
  deletedAccounts: number;
  prunedPools: number;
}> {
  if (
    input.pruneMissingAccounts &&
    input.accounts.length === 0 &&
    !input.confirmEmptyPrune
  ) {
    throw new SnapshotSyncValidationError(
      "EMPTY_PRUNE_REJECTED",
      "EMPTY_PRUNE_REJECTED: 空快照禁止删除现有账号（需显式设置 confirmEmptyPrune: true）",
    );
  }

  const db = options?.db ?? prisma;
  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone ?? getAppTimeZone();

  await applyDueResets(db, now, timeZone);

  return db.$transaction(
    async (tx) => {
      const existingAccounts = await tx.account.findMany({
        include: { pools: true },
      });

      const byId = new Map(existingAccounts.map((acc) => [acc.id, acc]));
      const byAccountKey = new Map<string, (typeof existingAccounts)[number]>();
      for (const acc of existingAccounts) {
        const key = acc.accountKey?.trim().toLowerCase();
        if (key) {
          byAccountKey.set(key, acc);
        }
      }

      const matchedAccountIds = new Set<string>();
      let prunedPools = 0;

      for (const accInput of input.accounts) {
        const normalizedKey = accInput.accountKey
          ? accInput.accountKey.trim().toLowerCase() || null
          : null;

        let existing =
          accInput.id && !matchedAccountIds.has(accInput.id)
            ? byId.get(accInput.id)
            : undefined;

        if (!existing && normalizedKey) {
          const byKeyMatch = byAccountKey.get(normalizedKey);
          if (byKeyMatch && !matchedAccountIds.has(byKeyMatch.id)) {
            existing = byKeyMatch;
          }
        }

        if (!existing && normalizedKey) {
          existing = existingAccounts.find(
            (acc) =>
              !matchedAccountIds.has(acc.id) &&
              !acc.accountKey &&
              (acc.emailHint ?? "").trim().toLowerCase() === normalizedKey,
          );
        }

        let targetAccountId: string;
        const existingPools = existing?.pools ?? [];

        if (existing) {
          matchedAccountIds.add(existing.id);
          targetAccountId = existing.id;

          const canSetAccountKey =
            accInput.accountKey !== undefined &&
            (!normalizedKey ||
              !byAccountKey.has(normalizedKey) ||
              byAccountKey.get(normalizedKey)?.id === existing.id);

          await tx.account.update({
            where: { id: existing.id },
            data: {
              ...(canSetAccountKey ? { accountKey: normalizedKey } : {}),
              name: accInput.name,
              ...(accInput.emailHint !== undefined
                ? { emailHint: accInput.emailHint }
                : {}),
              ...(accInput.chromeProfile !== undefined
                ? { chromeProfile: accInput.chromeProfile }
                : {}),
              colorTag: accInput.colorTag,
              planTier: accInput.planTier,
              ...(accInput.ecosystemTags !== undefined
                ? { ecosystemTagsJson: JSON.stringify(accInput.ecosystemTags) }
                : {}),
              ...(accInput.billingProvider !== undefined
                ? { billingProvider: accInput.billingProvider }
                : {}),
              ...(accInput.monthlyCost !== undefined
                ? { monthlyCost: accInput.monthlyCost }
                : {}),
              ...(accInput.currency !== undefined
                ? { currency: accInput.currency }
                : {}),
              renewalDate: accInput.renewalDate,
              expiryDate: accInput.expiryDate,
              ...(accInput.billingDay !== undefined
                ? { billingDay: accInput.billingDay }
                : {}),
              ...(accInput.billingAlertDismissedCycle !== undefined
                ? {
                    billingAlertDismissedCycle:
                      accInput.billingAlertDismissedCycle,
                  }
                : {}),
              ...(accInput.lastSyncedAt !== undefined
                ? {
                    lastSyncedAt: accInput.lastSyncedAt
                      ? new Date(accInput.lastSyncedAt)
                      : null,
                  }
                : accInput.syncStatus === "synced"
                  ? { lastSyncedAt: now }
                  : {}),
              syncStatus: accInput.syncStatus,
              ...(accInput.lastSyncError !== undefined
                ? { lastSyncError: accInput.lastSyncError }
                : {}),
              sortOrder: accInput.sortOrder,
            },
          });
        } else {
          const canUseKey =
            normalizedKey !== null && !byAccountKey.has(normalizedKey);
          const created = await tx.account.create({
            data: {
              ...(accInput.id ? { id: accInput.id } : {}),
              accountKey: canUseKey ? normalizedKey : null,
              name: accInput.name,
              emailHint: accInput.emailHint ?? null,
              chromeProfile: accInput.chromeProfile ?? null,
              colorTag: accInput.colorTag,
              planTier: accInput.planTier,
              ecosystemTagsJson: JSON.stringify(accInput.ecosystemTags ?? []),
              billingProvider: accInput.billingProvider ?? null,
              renewalDate: accInput.renewalDate,
              expiryDate: accInput.expiryDate,
              billingDay: accInput.billingDay ?? null,
              monthlyCost: accInput.monthlyCost ?? null,
              currency: accInput.currency ?? "USD",
              billingAlertDismissedCycle:
                accInput.billingAlertDismissedCycle ?? null,
              lastSyncedAt: accInput.lastSyncedAt
                ? new Date(accInput.lastSyncedAt)
                : accInput.syncStatus === "synced"
                  ? now
                  : null,
              syncStatus: accInput.syncStatus,
              lastSyncError: accInput.lastSyncError ?? null,
              sortOrder: accInput.sortOrder,
            },
          });
          targetAccountId = created.id;
          matchedAccountIds.add(created.id);
        }

        const poolByKey = new Map(existingPools.map((p) => [p.poolKey, p]));
        const incomingPoolKeys = new Set<string>();
        let maxSort = existingPools.reduce(
          (m, p) => Math.max(m, p.sortOrder),
          -1,
        );

        for (const poolInput of accInput.pools) {
          incomingPoolKeys.add(poolInput.poolKey);
          const currentPool = poolByKey.get(poolInput.poolKey);
          if (!currentPool) {
            maxSort += 1;
          }
          await upsertSyncPool(tx, {
            accountId: targetAccountId,
            currentPool,
            poolInput,
            fallbackSortOrder: maxSort,
            forceEnabled: false,
            defaultLastUpdatedBy: "api",
            now,
            timeZone,
          });
        }

        if (input.pruneMissingPools && existing) {
          const poolIdsToDelete = existingPools
            .filter((p) => !incomingPoolKeys.has(p.poolKey))
            .map((p) => p.id);
          if (poolIdsToDelete.length > 0) {
            await tx.quotaPool.deleteMany({
              where: { id: { in: poolIdsToDelete } },
            });
            prunedPools += poolIdsToDelete.length;
          }
        }
      }

      let deletedAccounts = 0;
      if (input.pruneMissingAccounts) {
        const accountIdsToDelete = existingAccounts
          .filter((acc) => !matchedAccountIds.has(acc.id))
          .map((acc) => acc.id);

        if (accountIdsToDelete.length > 0) {
          await tx.account.deleteMany({
            where: { id: { in: accountIdsToDelete } },
          });
          deletedAccounts = accountIdsToDelete.length;
        }
      }

      return {
        syncedAccounts: input.accounts.length,
        deletedAccounts,
        prunedPools,
      };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}
