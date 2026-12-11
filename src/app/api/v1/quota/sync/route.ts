import { NextResponse } from "next/server";
import { verifySyncApiKey } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { mapAccountToDto, mapPoolToDto } from "@/lib/quota/mapper";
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
import { syncQuotaBatchSchema, syncQuotaSchema } from "@/lib/validators";
import type { PlanTier, PoolMode, QuotaStatus, ResetType } from "@/types/quota";

export const dynamic = "force-dynamic";

const DEFAULT_COLOR_CYCLE = [
  "#3B82F6",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
  "#06B6D4",
];

function computeSyncNextResetAt(params: {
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

export async function POST(request: Request) {
  try {
    const expectedKey = process.env.SYNC_API_KEY?.trim();
    if (!expectedKey) {
      return NextResponse.json(
        { error: "服务端未配置 SYNC_API_KEY" },
        { status: 503 },
      );
    }

    const providedKey = request.headers.get("x-api-key");
    if (!verifySyncApiKey(providedKey, expectedKey)) {
      return NextResponse.json(
        { error: "无效或缺失 X-API-Key" },
        { status: 401 },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "请求体需为有效 JSON" }, { status: 400 });
    }

    const now = new Date();
    const timeZone = getAppTimeZone();

    // Branch: V2 Batch Upsert mode
    if (
      body &&
      typeof body === "object" &&
      (body as { mode?: unknown }).mode === "batch"
    ) {
      const parsed = syncQuotaBatchSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "批量同步参数校验失败", details: parsed.error.flatten() },
          { status: 400 },
        );
      }

      const input = parsed.data;
      const normalizedKey = input.accountKey.trim().toLowerCase();
      await applyDueResets(prisma, now, timeZone);

      const result = await prisma.$transaction(
        async (tx) => {
          let existing = await tx.account.findUnique({
            where: { accountKey: normalizedKey },
            include: { pools: true },
          });

          if (!existing) {
            const unboundAccounts = await tx.account.findMany({
              where: { accountKey: null },
              include: { pools: true },
            });
            existing =
              unboundAccounts.find(
                (acc) =>
                  (acc.emailHint ?? "").trim().toLowerCase() === normalizedKey,
              ) ?? null;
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
            const planTier: PlanTier = input.account?.planTier ?? "AI Pro";
            const defaultName =
              input.account?.defaultName ??
              (normalizedKey.includes("@")
                ? normalizedKey.split("@")[0]!
                : normalizedKey);

            const templatePools = buildCoreTemplatePools(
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
                billingDay: input.account?.billingDay ?? null,
                monthlyCost: input.account?.monthlyCost ?? null,
                currency: input.account?.currency ?? "USD",
                lastSyncedAt: input.syncStatus === "synced" ? now : null,
                syncStatus: input.syncStatus,
                lastSyncError: input.syncError ?? null,
                sortOrder: nextSortOrder,
                pools: {
                  create: missingTemplates,
                },
              },
              include: { pools: true },
            });
          } else {
            await tx.account.update({
              where: { id: existing.id },
              data: {
                ...(!existing.accountKey ? { accountKey: normalizedKey } : {}),
                ...(input.account?.emailHint !== undefined
                  ? { emailHint: input.account.emailHint }
                  : {}),
                ...(input.account?.chromeProfile !== undefined
                  ? { chromeProfile: input.account.chromeProfile }
                  : {}),
                ...(input.account?.planTier !== undefined
                  ? { planTier: input.account.planTier }
                  : {}),
                ...(input.account?.monthlyCost !== undefined
                  ? { monthlyCost: input.account.monthlyCost }
                  : {}),
                ...(input.account?.currency !== undefined
                  ? { currency: input.account.currency }
                  : {}),
                ...(input.account?.billingDay !== undefined
                  ? { billingDay: input.account.billingDay }
                  : {}),
                ...(input.syncStatus === "synced" ? { lastSyncedAt: now } : {}),
                syncStatus: input.syncStatus,
                lastSyncError:
                  input.syncError !== undefined ? input.syncError : null,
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

            if (currentPool) {
              const mode = (poolInput.mode ?? currentPool.mode) as PoolMode;
              let nextStatus = poolInput.status;
              let nextPercentage =
                poolInput.percentage !== undefined
                  ? clampPercentage(poolInput.percentage)
                  : undefined;

              if (mode === "status") {
                if (nextPercentage !== undefined && nextStatus === undefined) {
                  nextStatus = percentageToStatus(nextPercentage);
                } else if (
                  nextStatus !== undefined &&
                  nextPercentage === undefined
                ) {
                  nextPercentage = statusToPercentage(nextStatus);
                }
              } else {
                const effRem =
                  poolInput.remainingValue ?? currentPool.remainingValue ?? 0;
                const effTotal =
                  poolInput.totalValue ?? currentPool.totalValue ?? 0;
                if (effTotal > 0 && nextPercentage === undefined) {
                  nextPercentage = clampPercentage((effRem / effTotal) * 100);
                }
              }

              const resetType = (poolInput.resetType ??
                currentPool.resetType) as ResetType;
              const nextResetAt = computeSyncNextResetAt({
                explicitNextResetAt: poolInput.nextResetAt,
                status: nextStatus,
                resetType,
                cooldownHours:
                  poolInput.cooldownHours ?? currentPool.cooldownHours,
                dailyResetTime:
                  poolInput.dailyResetTime ?? currentPool.dailyResetTime,
                resetDayOfMonth:
                  poolInput.resetDayOfMonth ?? currentPool.resetDayOfMonth,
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
                  ...(poolInput.layer !== undefined
                    ? { layer: poolInput.layer }
                    : {}),
                  ...(nextStatus !== undefined ? { status: nextStatus } : {}),
                  ...(nextPercentage !== undefined
                    ? { percentage: nextPercentage }
                    : {}),
                  ...(poolInput.remainingValue !== undefined
                    ? {
                        remainingValue: Math.max(
                          0,
                          Number(poolInput.remainingValue.toFixed(4)),
                        ),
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
                  ...(nextResetAt !== undefined ? { nextResetAt } : {}),
                  enabled: true,
                  lastUpdatedBy: "api",
                },
              });
            } else {
              maxSort += 1;
              const inferredMode: PoolMode =
                poolInput.mode ??
                (poolInput.remainingValue !== undefined ||
                poolInput.totalValue !== undefined
                  ? "numeric"
                  : "status");
              const resetType: ResetType =
                poolInput.resetType ??
                (inferredMode === "numeric" ? "monthly_day" : "rolling_cooldown");

              let status = poolInput.status;
              let percentage =
                poolInput.percentage !== undefined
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
                const tot = poolInput.totalValue ?? rem;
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
                  accountId: existing.id,
                  category: poolInput.category ?? "custom",
                  layer: poolInput.layer ?? "core",
                  enabled: true,
                  name: poolInput.name ?? poolInput.poolKey,
                  poolKey: poolInput.poolKey,
                  mode: inferredMode,
                  status: inferredMode === "status" ? (status ?? "full") : null,
                  percentage: percentage ?? null,
                  remainingValue:
                    inferredMode === "numeric"
                      ? (poolInput.remainingValue ?? 0)
                      : null,
                  totalValue:
                    inferredMode === "numeric"
                      ? (poolInput.totalValue ?? poolInput.remainingValue ?? 0)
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
                  alertDaysBeforeReset: resetType === "monthly_day" ? 5 : 0,
                  sortOrder: maxSort,
                  lastUpdatedBy: "api",
                },
              });
            }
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

      return NextResponse.json({
        ok: true,
        mode: "batch",
        created: result.created,
        poolsSynced: input.pools.length,
        account: mapAccountToDto(result.account),
      });
    }

    // Branch: V1 Single-pool mode (backward compatible)
    const parsed = syncQuotaSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const input = parsed.data;
    await applyDueResets(prisma, now, timeZone);

    const account = input.accountId
      ? await prisma.account.findUnique({ where: { id: input.accountId } })
      : await prisma.account.findFirst({ where: { name: input.accountName } });

    if (!account) {
      return NextResponse.json({ error: "未找到目标账号" }, { status: 404 });
    }

    const pool = await prisma.quotaPool.findUnique({
      where: {
        accountId_poolKey: {
          accountId: account.id,
          poolKey: input.poolKey,
        },
      },
    });

    if (!pool) {
      return NextResponse.json(
        { error: `账号「${account.name}」下未找到 poolKey="${input.poolKey}" 的额度池` },
        { status: 404 },
      );
    }

    if (
      (input.status !== undefined || input.percentage !== undefined) &&
      pool.mode !== "status" &&
      input.remainingValue === undefined
    ) {
      if (input.status !== undefined) {
        return NextResponse.json(
          { error: `额度池「${pool.name}」为数值型，不支持更新 status` },
          { status: 400 },
        );
      }
    }

    if (input.remainingValue !== undefined && pool.mode !== "numeric") {
      return NextResponse.json(
        { error: `额度池「${pool.name}」为状态型，不支持更新 remainingValue` },
        { status: 400 },
      );
    }

    let nextStatus = input.status;
    let nextPercentage =
      input.percentage !== undefined
        ? clampPercentage(input.percentage)
        : undefined;

    if (pool.mode === "status") {
      if (nextPercentage !== undefined && nextStatus === undefined) {
        nextStatus = percentageToStatus(nextPercentage);
      } else if (nextStatus !== undefined && nextPercentage === undefined) {
        nextPercentage = statusToPercentage(nextStatus);
      }
    }

    const nextResetAt = computeSyncNextResetAt({
      explicitNextResetAt: input.nextResetAt,
      status: nextStatus,
      resetType: pool.resetType as ResetType,
      cooldownHours: pool.cooldownHours,
      dailyResetTime: pool.dailyResetTime,
      resetDayOfMonth: pool.resetDayOfMonth,
      existingNextResetAt: pool.nextResetAt,
      now,
      timeZone,
    });

    const [updated] = await prisma.$transaction([
      prisma.quotaPool.update({
        where: { id: pool.id },
        data: {
          ...(nextStatus !== undefined ? { status: nextStatus } : {}),
          ...(nextPercentage !== undefined ? { percentage: nextPercentage } : {}),
          ...(input.remainingValue !== undefined
            ? {
                remainingValue: Math.max(
                  0,
                  Number(input.remainingValue.toFixed(4)),
                ),
              }
            : {}),
          ...(nextResetAt !== undefined ? { nextResetAt } : {}),
          lastUpdatedBy: "api",
        },
      }),
      prisma.account.update({
        where: { id: account.id },
        data: {
          lastSyncedAt: now,
          syncStatus: "synced",
          lastSyncError: null,
        },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      mode: "single",
      account: { id: account.id, name: account.name },
      pool: mapPoolToDto(updated),
    });
  } catch (error) {
    console.error("[api/v1/quota/sync POST] Failed:", error);
    return NextResponse.json({ error: "同步额度失败" }, { status: 500 });
  }
}
