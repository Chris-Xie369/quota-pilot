import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { mapPoolToDto } from "@/lib/quota/mapper";
import {
  applyDueResets,
  computeInitialNextResetAt,
  getAppTimeZone,
} from "@/lib/quota/reset-engine";
import { createPoolSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    const parsed = createPoolSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const input = parsed.data;
    await applyDueResets(prisma);
    const account = await prisma.account.findUnique({
      where: { id: input.accountId },
      include: { pools: true },
    });
    if (!account) {
      return NextResponse.json({ error: "所属账号不存在" }, { status: 404 });
    }

    const prefix = input.category === "antigravity" ? "ag_pool" : "custom";
    const generatedKey = `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
    const poolKey = input.poolKey ?? generatedKey;

    if (account.pools.some((p) => p.poolKey === poolKey)) {
      return NextResponse.json(
        { error: `该账号已存在 poolKey="${poolKey}" 的额度池` },
        { status: 409 },
      );
    }

    const maxSort = account.pools.reduce(
      (max, p) => Math.max(max, p.sortOrder),
      -1,
    );
    const now = new Date();
    const timeZone = getAppTimeZone();

    const nextResetAt = input.nextResetAt ? new Date(input.nextResetAt) : computeInitialNextResetAt(
      {
        resetType: input.resetType,
        dailyResetTime: input.dailyResetTime,
        resetDayOfMonth: input.resetDayOfMonth,
      },
      now,
      timeZone,
    );

    const totalValue =
      input.mode === "numeric" ? (input.totalValue ?? null) : null;
    const remainingValue =
      input.mode === "numeric"
        ? (input.remainingValue ?? totalValue ?? 100)
        : null;

    const alertDays =
      input.alertDaysBeforeReset ??
      (input.resetType === "monthly_day" ? 5 : 0);

    const created = await prisma.quotaPool.create({
      data: {
        accountId: input.accountId,
        category: input.category,
        layer: input.layer,
        enabled: true,
        name: input.name,
        poolKey,
        mode: input.mode,
        status: input.mode === "status" ? input.status : null,
        percentage: input.percentage ?? null,
        remainingValue,
        totalValue,
        unit: input.mode === "numeric" ? (input.unit ?? "次") : null,
        quickStep: input.mode === "numeric" ? (input.quickStep ?? 1) : null,
        quickStepSecondary:
          input.mode === "numeric" ? (input.quickStepSecondary ?? null) : null,
        resetType: input.resetType,
        cooldownHours:
          input.resetType === "rolling_cooldown"
            ? (input.cooldownHours ?? 5)
            : (input.cooldownHours ?? null),
        dailyResetTime:
          input.resetType === "daily"
            ? (input.dailyResetTime ?? "00:00")
            : (input.dailyResetTime ?? null),
        resetDayOfMonth:
          input.resetType === "monthly_day"
            ? (input.resetDayOfMonth ?? 1)
            : (input.resetDayOfMonth ?? null),
        nextResetAt,
        alertDaysBeforeReset: alertDays,
        sortOrder: maxSort + 1,
        lastUpdatedBy: "manual",
      },
    });

    return NextResponse.json({ pool: mapPoolToDto(created) }, { status: 201 });
  } catch (error) {
    console.error("[api/pools POST] Failed:", error);
    return NextResponse.json({ error: "新增额度池失败" }, { status: 500 });
  }
}
