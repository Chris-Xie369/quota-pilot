import type { PrismaClient, QuotaPool } from "@prisma/client";
import type { PoolMode, QuotaStatus, ResetType } from "@/types/quota";

export const DEFAULT_APP_TIMEZONE = "Asia/Shanghai";

export function getAppTimeZone(): string {
  return process.env.APP_TIMEZONE?.trim() || DEFAULT_APP_TIMEZONE;
}

export interface ZonedDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

export function getZonedParts(
  date: Date,
  timeZone: string = getAppTimeZone(),
): ZonedDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = Number(part.value);
    }
  }

  return {
    year: map.year ?? date.getUTCFullYear(),
    month: map.month ?? date.getUTCMonth() + 1,
    day: map.day ?? date.getUTCDate(),
    hour: (map.hour ?? date.getUTCHours()) % 24,
    minute: map.minute ?? date.getUTCMinutes(),
    second: map.second ?? date.getUTCSeconds(),
  };
}

export function zonedLocalToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string = getAppTimeZone(),
): Date {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  const refine = (guessMs: number): number => {
    const p = getZonedParts(new Date(guessMs), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    return targetUtc - (asUtc - guessMs);
  };

  const pass1 = refine(targetUtc);
  const pass2 = refine(pass1);
  return new Date(pass2);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDailyTime(dailyResetTime: string | null | undefined): {
  hour: number;
  minute: number;
} {
  if (!dailyResetTime) return { hour: 0, minute: 0 };
  const match = /^(\d{1,2}):(\d{2})$/.exec(dailyResetTime.trim());
  if (!match) return { hour: 0, minute: 0 };
  const hour = Math.min(23, Math.max(0, Number(match[1])));
  const minute = Math.min(59, Math.max(0, Number(match[2])));
  return { hour, minute };
}

export function computeCooldownReset(
  cooldownHours: number | null | undefined,
  now: Date = new Date(),
): Date {
  const hours = cooldownHours && cooldownHours > 0 ? cooldownHours : 5;
  return new Date(now.getTime() + hours * 3_600_000);
}

export function computeNextDailyReset(
  dailyResetTime: string | null | undefined,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): Date {
  const { hour, minute } = parseDailyTime(dailyResetTime);
  const current = getZonedParts(now, timeZone);

  let candidate = zonedLocalToUtc(
    current.year,
    current.month,
    current.day,
    hour,
    minute,
    timeZone,
  );

  if (candidate.getTime() <= now.getTime()) {
    const nextDay = new Date(Date.UTC(current.year, current.month - 1, current.day + 1));
    candidate = zonedLocalToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      hour,
      minute,
      timeZone,
    );
  }

  return candidate;
}

export function computeNextMonthlyReset(
  resetDayOfMonth: number | null | undefined,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): Date {
  const desiredDay =
    resetDayOfMonth && resetDayOfMonth >= 1 && resetDayOfMonth <= 31
      ? Math.floor(resetDayOfMonth)
      : 1;
  const current = getZonedParts(now, timeZone);

  const clampedCurrentDay = Math.min(desiredDay, daysInMonth(current.year, current.month));
  let candidate = zonedLocalToUtc(
    current.year,
    current.month,
    clampedCurrentDay,
    0,
    0,
    timeZone,
  );

  if (candidate.getTime() <= now.getTime()) {
    const nextMonthYear = current.month === 12 ? current.year + 1 : current.year;
    const nextMonth = current.month === 12 ? 1 : current.month + 1;
    const clampedNextDay = Math.min(desiredDay, daysInMonth(nextMonthYear, nextMonth));
    candidate = zonedLocalToUtc(nextMonthYear, nextMonth, clampedNextDay, 0, 0, timeZone);
  }

  return candidate;
}

export function computeInitialNextResetAt(
  rule: {
    resetType: ResetType;
    dailyResetTime?: string | null;
    resetDayOfMonth?: number | null;
  },
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): Date | null {
  switch (rule.resetType) {
    case "daily":
      return computeNextDailyReset(rule.dailyResetTime, now, timeZone);
    case "monthly_day":
      return computeNextMonthlyReset(rule.resetDayOfMonth, now, timeZone);
    case "rolling_cooldown":
    case "manual":
    default:
      return null;
  }
}

export type PoolResetEvaluationInput = Pick<
  QuotaPool,
  | "id"
  | "mode"
  | "status"
  | "remainingValue"
  | "totalValue"
  | "resetType"
  | "dailyResetTime"
  | "resetDayOfMonth"
  | "nextResetAt"
> & { poolKey?: string };

export interface PoolResetPatch {
  status?: QuotaStatus;
  percentage: number | null;
  remainingValue?: number | null;
  nextResetAt: Date | null;
  alertDismissedCycle?: null;
  lastUpdatedBy: "auto_reset";
}

export function evaluatePoolReset(
  pool: PoolResetEvaluationInput,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): PoolResetPatch | null {
  if (!pool.nextResetAt || pool.nextResetAt.getTime() > now.getTime()) {
    return null;
  }

  const mode = pool.mode as PoolMode;
  const resetType = pool.resetType as ResetType;

  let nextResetAt: Date | null = null;
  if (resetType === "daily") {
    nextResetAt = computeNextDailyReset(pool.dailyResetTime, now, timeZone);
  } else if (resetType === "monthly_day") {
    nextResetAt = computeNextMonthlyReset(pool.resetDayOfMonth, now, timeZone);
  }

  if (mode === "status") {
    return {
      status: "full",
      percentage: 100,
      nextResetAt,
      lastUpdatedBy: "auto_reset",
    };
  }

  const grant = pool.poolKey?.startsWith("cloud_grant_") || pool.poolKey?.startsWith("colab_expiry_");
  return {
    remainingValue: grant ? null : pool.totalValue,
    percentage: !grant && pool.totalValue ? 100 : null,
    nextResetAt,
    alertDismissedCycle: null,
    lastUpdatedBy: "auto_reset",
  };
}

export async function applyDueResets(
  prismaClient: PrismaClient,
  now: Date = new Date(),
  timeZone: string = getAppTimeZone(),
): Promise<{ resetCount: number; resetPoolIds: string[] }> {
  const duePools = await prismaClient.quotaPool.findMany({
    where: {
      nextResetAt: {
        lte: now,
      },
    },
    select: {
      id: true,
      poolKey: true,
      mode: true,
      status: true,
      remainingValue: true,
      totalValue: true,
      resetType: true,
      dailyResetTime: true,
      resetDayOfMonth: true,
      nextResetAt: true,
    },
  });

  const updates: Array<{ id: string; patch: PoolResetPatch }> = [];
  for (const pool of duePools) {
    const patch = evaluatePoolReset(pool, now, timeZone);
    if (patch) {
      updates.push({ id: pool.id, patch });
    }
  }

  if (updates.length === 0) {
    return { resetCount: 0, resetPoolIds: [] };
  }

  await prismaClient.$transaction(
    updates.map(({ id, patch }) =>
      prismaClient.quotaPool.update({
        where: { id },
        data: patch,
      }),
    ),
  );

  return {
    resetCount: updates.length,
    resetPoolIds: updates.map((item) => item.id),
  };
}
