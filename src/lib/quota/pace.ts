import type { QuotaPoolDto, QuotaStatus, ResetType } from "@/types/quota";

export type PaceState = "overburning" | "surplus" | "on_track" | "none";

export interface PaceInfo {
  remainingPct: number;
  expectedRemainingPct: number | null;
  state: PaceState;
  tooltip: string;
}

export function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function statusToPercentage(status: QuotaStatus | null | undefined): number {
  switch (status) {
    case "full":
      return 100;
    case "half":
      return 50;
    case "low":
      return 20;
    case "limited":
      return 0;
    default:
      return 100;
  }
}

export function percentageToStatus(percentage: number): QuotaStatus {
  const clamped = clampPercentage(percentage);
  if (clamped <= 0) return "limited";
  if (clamped < 35) return "low";
  if (clamped < 80) return "half";
  return "full";
}

export function resolvePoolPercentage(
  pool: Pick<
    QuotaPoolDto,
    "mode" | "status" | "percentage" | "remainingValue" | "totalValue"
  >,
): number {
  if (pool.mode === "numeric") {
    const total = pool.totalValue ?? 0;
    const remaining = pool.remainingValue ?? 0;
    if (total <= 0) {
      return pool.percentage !== null && pool.percentage !== undefined
        ? clampPercentage(pool.percentage)
        : 0;
    }
    return clampPercentage((remaining / total) * 100);
  }

  if (pool.percentage !== null && pool.percentage !== undefined) {
    return clampPercentage(pool.percentage);
  }
  return statusToPercentage(pool.status);
}

export function inferWindowHours(
  pool: Pick<QuotaPoolDto, "windowHours" | "resetType" | "cooldownHours">,
): number | null {
  if (pool.windowHours && pool.windowHours > 0) {
    return pool.windowHours;
  }
  const resetType = pool.resetType as ResetType;
  switch (resetType) {
    case "rolling_cooldown":
      return pool.cooldownHours && pool.cooldownHours > 0 ? pool.cooldownHours : 5;
    case "daily":
      return 24;
    case "monthly_day":
      return 720;
    case "manual":
    default:
      return null;
  }
}

export function inferWindowLabel(
  pool: Pick<
    QuotaPoolDto,
    "windowLabel" | "windowHours" | "resetType" | "cooldownHours"
  >,
): string | null {
  if (pool.windowLabel && pool.windowLabel.trim().length > 0) {
    return pool.windowLabel.trim();
  }
  const hours = inferWindowHours(pool);
  if (hours === 168) return "7d";
  if (pool.resetType === "daily") return "每日";
  if (pool.resetType === "monthly_day") return "月度";
  if (pool.resetType === "rolling_cooldown") {
    const h = hours ?? 5;
    return Number.isInteger(h) ? `${h}h` : `${h}h`;
  }
  if (hours && hours < 24) return `${hours}h`;
  return null;
}

export function computePaceInfo(
  pool: Pick<
    QuotaPoolDto,
    | "mode"
    | "status"
    | "percentage"
    | "remainingValue"
    | "totalValue"
    | "windowHours"
    | "resetType"
    | "cooldownHours"
    | "nextResetAt"
  >,
  now: Date = new Date(),
): PaceInfo {
  const remainingPct = resolvePoolPercentage(pool);
  const windowHours = inferWindowHours(pool);

  if (!pool.nextResetAt || !windowHours || windowHours <= 0) {
    return {
      remainingPct,
      expectedRemainingPct: null,
      state: "none",
      tooltip: `剩余比例（Remaining %）：${remainingPct}%`,
    };
  }

  const resetMs = new Date(pool.nextResetAt).getTime();
  if (Number.isNaN(resetMs)) {
    return {
      remainingPct,
      expectedRemainingPct: null,
      state: "none",
      tooltip: `剩余比例（Remaining %）：${remainingPct}%`,
    };
  }

  const remainingMs = resetMs - now.getTime();
  if (remainingMs <= 0) {
    return {
      remainingPct,
      expectedRemainingPct: 0,
      state: "none",
      tooltip: `剩余比例（Remaining %）：${remainingPct}%（已到重置时间）`,
    };
  }

  const windowMs = windowHours * 3_600_000;
  const expectedRemainingPct = clampPercentage((remainingMs / windowMs) * 100);

  let state: PaceState = "on_track";
  let note = "节奏平稳";
  if (remainingPct < expectedRemainingPct - 15) {
    state = "overburning";
    note = "消耗偏快";
  } else if (remainingPct > expectedRemainingPct + 15) {
    state = "surplus";
    note = "余量充裕";
  }

  return {
    remainingPct,
    expectedRemainingPct,
    state,
    tooltip: `剩余比例 ${remainingPct}%（按当前剩余时间参考应剩 ${expectedRemainingPct}% · ${note}）`,
  };
}

export const POOL_DISPLAY_PRIORITY: readonly string[] = [
  "gemini_web",
  "gemini_weekly",
  "ag_gemini",
  "ag_gemini_weekly",
  "ag_claude",
  "ag_claude_weekly",
  "ai_credits",
  "flow_credits",
  "cloud_credit",
];

export function comparePoolDisplayOrder(
  a: { poolKey: string; sortOrder?: number },
  b: { poolKey: string; sortOrder?: number },
): number {
  const idxA = POOL_DISPLAY_PRIORITY.indexOf(a.poolKey);
  const idxB = POOL_DISPLAY_PRIORITY.indexOf(b.poolKey);
  if (idxA !== -1 && idxB !== -1) return idxA - idxB;
  if (idxA !== -1) return -1;
  if (idxB !== -1) return 1;
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
}
