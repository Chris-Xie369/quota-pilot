import { NextResponse } from "next/server";
import { applyDueResets } from "@/lib/quota/reset-engine";
import { prisma } from "@/lib/prisma";
import { mapPoolToDto } from "@/lib/quota/mapper";
import {
  clampPercentage,
  percentageToStatus,
  statusToPercentage,
} from "@/lib/quota/pace";
import {
  computeCooldownReset,
  computeInitialNextResetAt,
  getAppTimeZone,
} from "@/lib/quota/reset-engine";
import { updatePoolSchema } from "@/lib/validators";
import type { QuotaStatus, ResetType } from "@/types/quota";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = updatePoolSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    await applyDueResets(prisma);
    const existing = await prisma.quotaPool.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "额度池不存在" }, { status: 404 });
    }

    const input = parsed.data;
    const now = new Date();
    const timeZone = getAppTimeZone();

    const effectiveResetType = (input.resetType ?? existing.resetType) as ResetType;
    const effectiveCooldownHours =
      input.cooldownHours !== undefined
        ? input.cooldownHours
        : existing.cooldownHours;
    const effectiveDailyTime =
      input.dailyResetTime !== undefined
        ? input.dailyResetTime
        : existing.dailyResetTime;
    const effectiveResetDay =
      input.resetDayOfMonth !== undefined
        ? input.resetDayOfMonth
        : existing.resetDayOfMonth;

    let nextStatus: QuotaStatus | undefined = input.status;
    let nextPercentage: number | undefined =
      input.percentage !== undefined ? clampPercentage(input.percentage) : undefined;

    if (existing.mode === "status") {
      if (nextPercentage !== undefined && nextStatus === undefined) {
        nextStatus = percentageToStatus(nextPercentage);
      } else if (nextStatus !== undefined && nextPercentage === undefined) {
        nextPercentage = statusToPercentage(nextStatus);
      }
    }

    let nextResetAt: Date | null | undefined = undefined;

    if (input.nextResetAt !== undefined) {
      nextResetAt = input.nextResetAt ? new Date(input.nextResetAt) : null;
    } else if (input.adjustMinutes !== undefined) {
      const base =
        existing.nextResetAt && existing.nextResetAt.getTime() > now.getTime()
          ? existing.nextResetAt
          : now;
      nextResetAt = new Date(base.getTime() + input.adjustMinutes * 60_000);
    } else if (nextStatus === "limited") {
      if (effectiveResetType === "rolling_cooldown") {
        nextResetAt = computeCooldownReset(effectiveCooldownHours, now);
      } else if (
        (effectiveResetType === "daily" || effectiveResetType === "monthly_day") &&
        (!existing.nextResetAt || existing.nextResetAt.getTime() <= now.getTime())
      ) {
        nextResetAt = computeInitialNextResetAt(
          {
            resetType: effectiveResetType,
            dailyResetTime: effectiveDailyTime,
            resetDayOfMonth: effectiveResetDay,
          },
          now,
          timeZone,
        );
      }
    } else if (
      nextStatus === "full" &&
      (nextPercentage === undefined || nextPercentage >= 100) &&
      effectiveResetType === "rolling_cooldown"
    ) {
      nextResetAt = null;
    } else if (
      input.resetType !== undefined ||
      input.dailyResetTime !== undefined ||
      input.resetDayOfMonth !== undefined
    ) {
      if (effectiveResetType === "daily" || effectiveResetType === "monthly_day") {
        nextResetAt = computeInitialNextResetAt(
          {
            resetType: effectiveResetType,
            dailyResetTime: effectiveDailyTime,
            resetDayOfMonth: effectiveResetDay,
          },
          now,
          timeZone,
        );
      } else if (effectiveResetType === "manual") {
        nextResetAt = null;
      }
    }

    let nextRemaining: number | undefined = undefined;
    if (input.remainingValue !== undefined) {
      nextRemaining = Math.max(0, Number(input.remainingValue.toFixed(4)));
    } else if (input.delta !== undefined) {
      const base = existing.remainingValue ?? 0;
      nextRemaining = Math.max(0, Number((base + input.delta).toFixed(4)));
    }

    if (existing.mode === "numeric") {
      const effectiveTotal = input.totalValue ?? existing.totalValue ?? 0;
      const effectiveRemaining = nextRemaining ?? existing.remainingValue ?? 0;
      if (effectiveTotal > 0 && nextPercentage === undefined) {
        nextPercentage = clampPercentage((effectiveRemaining / effectiveTotal) * 100);
      }
    }

    const updated = await prisma.quotaPool.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(nextStatus !== undefined ? { status: nextStatus } : {}),
        ...(nextPercentage !== undefined ? { percentage: nextPercentage } : {}),
        ...(nextRemaining !== undefined ? { remainingValue: nextRemaining } : {}),
        ...(input.totalValue !== undefined ? { totalValue: input.totalValue } : {}),
        ...(input.unit !== undefined ? { unit: input.unit } : {}),
        ...(input.quickStep !== undefined ? { quickStep: input.quickStep } : {}),
        ...(input.quickStepSecondary !== undefined
          ? { quickStepSecondary: input.quickStepSecondary }
          : {}),
        ...(input.resetType !== undefined ? { resetType: input.resetType } : {}),
        ...(input.cooldownHours !== undefined
          ? { cooldownHours: input.cooldownHours }
          : {}),
        ...(input.dailyResetTime !== undefined
          ? { dailyResetTime: input.dailyResetTime }
          : {}),
        ...(input.resetDayOfMonth !== undefined
          ? { resetDayOfMonth: input.resetDayOfMonth }
          : {}),
        ...(input.windowHours !== undefined
          ? { windowHours: input.windowHours }
          : {}),
        ...(input.windowLabel !== undefined
          ? { windowLabel: input.windowLabel }
          : {}),
        ...(nextResetAt !== undefined ? { nextResetAt } : {}),
        ...(input.alertDaysBeforeReset !== undefined
          ? { alertDaysBeforeReset: input.alertDaysBeforeReset }
          : {}),
        lastUpdatedBy: "manual",
      },
    });

    return NextResponse.json({ pool: mapPoolToDto(updated) });
  } catch (error) {
    console.error("[api/pools/[id] PATCH] Failed:", error);
    return NextResponse.json({ error: "更新额度池失败" }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    await applyDueResets(prisma);
    const existing = await prisma.quotaPool.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "额度池不存在" }, { status: 404 });
    }

    await prisma.quotaPool.delete({ where: { id } });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    console.error("[api/pools/[id] DELETE] Failed:", error);
    return NextResponse.json({ error: "删除额度池失败" }, { status: 500 });
  }
}
