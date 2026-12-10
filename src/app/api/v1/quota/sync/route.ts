import { NextResponse } from "next/server";
import { verifySyncApiKey } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { mapPoolToDto } from "@/lib/quota/mapper";
import {
  applyDueResets,
  computeCooldownReset,
  computeInitialNextResetAt,
  getAppTimeZone,
} from "@/lib/quota/reset-engine";
import { syncQuotaSchema } from "@/lib/validators";
import type { ResetType } from "@/types/quota";

export const dynamic = "force-dynamic";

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

    const parsed = syncQuotaSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const now = new Date();
    const timeZone = getAppTimeZone();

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

    if (input.status !== undefined && pool.mode !== "status") {
      return NextResponse.json(
        { error: `额度池「${pool.name}」为数值型，不支持更新 status` },
        { status: 400 },
      );
    }

    if (input.remainingValue !== undefined && pool.mode !== "numeric") {
      return NextResponse.json(
        { error: `额度池「${pool.name}」为状态型，不支持更新 remainingValue` },
        { status: 400 },
      );
    }

    let nextResetAt: Date | null | undefined = undefined;
    const resetType = pool.resetType as ResetType;

    if (input.nextResetAt !== undefined) {
      nextResetAt = input.nextResetAt ? new Date(input.nextResetAt) : null;
    } else if (input.status === "limited") {
      if (resetType === "rolling_cooldown") {
        nextResetAt = computeCooldownReset(pool.cooldownHours, now);
      } else if (
        (resetType === "daily" || resetType === "monthly_day") &&
        (!pool.nextResetAt || pool.nextResetAt.getTime() <= now.getTime())
      ) {
        nextResetAt = computeInitialNextResetAt(
          {
            resetType,
            dailyResetTime: pool.dailyResetTime,
            resetDayOfMonth: pool.resetDayOfMonth,
          },
          now,
          timeZone,
        );
      }
    } else if (input.status === "full" && resetType === "rolling_cooldown") {
      nextResetAt = null;
    }

    const updated = await prisma.quotaPool.update({
      where: { id: pool.id },
      data: {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.remainingValue !== undefined
          ? { remainingValue: Math.max(0, Number(input.remainingValue.toFixed(4))) }
          : {}),
        ...(nextResetAt !== undefined ? { nextResetAt } : {}),
        lastUpdatedBy: "api",
      },
    });

    return NextResponse.json({
      ok: true,
      account: { id: account.id, name: account.name },
      pool: mapPoolToDto(updated),
    });
  } catch (error) {
    console.error("[api/v1/quota/sync POST] Failed:", error);
    return NextResponse.json({ error: "同步额度失败" }, { status: 500 });
  }
}
