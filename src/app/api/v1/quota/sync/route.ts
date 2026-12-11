import { NextResponse } from "next/server";
import { verifySyncApiKey } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { loadDashboardData } from "@/lib/quota/dashboard-loader";
import { mapPoolToDto } from "@/lib/quota/mapper";
import {
  clampPercentage,
  percentageToStatus,
  statusToPercentage,
} from "@/lib/quota/pace";
import { applyDueResets, getAppTimeZone } from "@/lib/quota/reset-engine";
import {
  applyBatchSyncToDatabase,
  applySnapshotSyncToDatabase,
  computeSyncNextResetAt,
  SnapshotSyncValidationError,
} from "@/lib/quota/sync-service";
import {
  syncQuotaBatchSchema,
  syncQuotaSchema,
  syncSnapshotSchema,
} from "@/lib/validators";
import type { ResetType } from "@/types/quota";

export const dynamic = "force-dynamic";

function authorizeSyncRequest(request: Request): NextResponse | null {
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

  return null;
}

export async function GET(request: Request) {
  try {
    const authError = authorizeSyncRequest(request);
    if (authError) return authError;

    const dashboard = await loadDashboardData();
    return NextResponse.json({
      ok: true,
      serverTime: dashboard.serverTime,
      settings: dashboard.settings,
      accounts: dashboard.accounts,
    });
  } catch (error) {
    console.error("[api/v1/quota/sync GET] Failed:", error);
    return NextResponse.json({ error: "获取云端快照失败" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authError = authorizeSyncRequest(request);
    if (authError) return authError;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "请求体需为有效 JSON" }, { status: 400 });
    }

    const now = new Date();
    const timeZone = getAppTimeZone();

    // Branch: Desktop full snapshot sync mode
    if (
      body &&
      typeof body === "object" &&
      (body as { mode?: unknown }).mode === "snapshot_sync"
    ) {
      const parsed = syncSnapshotSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "快照同步参数校验失败", details: parsed.error.flatten() },
          { status: 400 },
        );
      }

      if (
        parsed.data.pruneMissingAccounts &&
        parsed.data.accounts.length === 0 &&
        !parsed.data.confirmEmptyPrune
      ) {
        return NextResponse.json(
          {
            error:
              "EMPTY_PRUNE_REJECTED: 空快照禁止删除现有账号（需显式设置 confirmEmptyPrune: true）",
            code: "EMPTY_PRUNE_REJECTED",
          },
          { status: 400 },
        );
      }

      const result = await applySnapshotSyncToDatabase(parsed.data, {
        now,
        timeZone,
      });

      return NextResponse.json({
        ok: true,
        mode: "snapshot_sync",
        syncedAccounts: result.syncedAccounts,
        deletedAccounts: result.deletedAccounts,
        prunedPools: result.prunedPools,
      });
    }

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

      const result = await applyBatchSyncToDatabase(parsed.data, {
        now,
        timeZone,
      });

      return NextResponse.json({
        ok: true,
        mode: "batch",
        created: result.created,
        poolsSynced: result.poolsSynced,
        account: result.account,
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
    if (error instanceof SnapshotSyncValidationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 },
      );
    }
    console.error("[api/v1/quota/sync POST] Failed:", error);
    return NextResponse.json({ error: "同步额度失败" }, { status: 500 });
  }
}
