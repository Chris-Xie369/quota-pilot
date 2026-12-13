import { resolvePoolPercentage } from "@/lib/quota/pace";
import type { AccountDto, QuotaPoolDto } from "@/types/quota";

const DAY_MS = 86_400_000;
const DEFAULT_MONTHLY_ALERT_DAYS = 5;

export interface AccountRingMetrics {
  outerWeeklyPct: number;
  innerShortPct: number;
  bottleneckPct: number;
  severity: "healthy" | "warning" | "danger";
  hasLiveData: boolean;
}

/**
 * Determine whether a pool's current value came from a real/live source
 * (either direct API/CDP/Hook sync or an automatic timer reset of a live pool).
 */
export function isRealPoolSource(
  pool: Pick<QuotaPoolDto, "lastUpdatedBy">,
): boolean {
  return pool.lastUpdatedBy === "api" || pool.lastUpdatedBy === "auto_reset";
}

export function isWeeklyPool(pool: QuotaPoolDto): boolean {
  if (pool.category === "credits" || pool.category === "cloud_credit") {
    return false;
  }
  if (pool.windowHours === 168 || pool.cooldownHours === 168) return true;
  if (pool.poolKey.endsWith("_weekly")) return true;
  return pool.windowLabel?.trim().toLowerCase() === "7d";
}

export function isShortWindowPool(pool: QuotaPoolDto): boolean {
  if (isWeeklyPool(pool)) return false;
  if (pool.category === "credits" || pool.category === "cloud_credit") {
    return false;
  }
  if (pool.windowHours !== null && pool.windowHours > 24) {
    return false;
  }
  if (pool.windowHours === 5 || pool.cooldownHours === 5) return true;
  if (pool.windowLabel?.trim().toLowerCase() === "5h") return true;
  if (pool.category === "gemini" || pool.category === "antigravity") {
    return pool.windowHours === null || pool.windowHours <= 24;
  }
  return false;
}

function isCorePoolExpiringSoon(pool: QuotaPoolDto, nowMs: number): boolean {
  if (!pool.enabled || pool.layer !== "core" || !pool.nextResetAt) {
    return false;
  }

  const thresholdDays =
    pool.alertDaysBeforeReset > 0
      ? pool.alertDaysBeforeReset
      : pool.resetType === "monthly_day"
        ? DEFAULT_MONTHLY_ALERT_DAYS
        : 0;
  if (thresholdDays <= 0) {
    return false;
  }

  const resetMs = new Date(pool.nextResetAt).getTime();
  if (Number.isNaN(resetMs)) {
    return false;
  }

  const diffMs = resetMs - nowMs;
  if (diffMs <= 0 || diffMs > thresholdDays * DAY_MS) {
    return false;
  }

  if (pool.mode === "numeric") {
    return (pool.remainingValue ?? 0) > 0;
  }
  return resolvePoolPercentage(pool) > 0;
}

/**
 * Compute dual-ring HUD metrics (outer 7d weekly ring, inner 5h short ring, bottleneck & severity)
 * for an account without mutating input or returning NaN on missing/partial pools.
 */
export function computeAccountRingMetrics(
  account: AccountDto,
  now: Date = new Date(),
): AccountRingMetrics {
  const enabledPools = (account.pools ?? []).filter((pool) => pool.enabled);
  if (enabledPools.length === 0) {
    return {
      outerWeeklyPct: 100,
      innerShortPct: 100,
      bottleneckPct: 100,
      severity: "healthy",
      hasLiveData: false,
    };
  }

  const realPools = enabledPools.filter((pool) => isRealPoolSource(pool));
  const hasLiveData = realPools.length > 0;

  // Prefer live API-synced or auto-reset 7d/5h pools so un-synced template defaults do not skew HUD telemetry.
  const realRingCandidates = realPools.filter(
    (pool) => isWeeklyPool(pool) || isShortWindowPool(pool),
  );
  const ringSourcePools =
    realRingCandidates.length > 0 ? realRingCandidates : enabledPools;

  const weeklyPcts = ringSourcePools
    .filter(isWeeklyPool)
    .map((pool) => resolvePoolPercentage(pool));
  const shortPcts = ringSourcePools
    .filter(isShortWindowPool)
    .map((pool) => resolvePoolPercentage(pool));

  let outerWeeklyPct: number;
  let innerShortPct: number;

  if (weeklyPcts.length > 0 && shortPcts.length > 0) {
    outerWeeklyPct = Math.min(...weeklyPcts);
    innerShortPct = Math.min(...shortPcts);
  } else if (weeklyPcts.length > 0) {
    outerWeeklyPct = Math.min(...weeklyPcts);
    innerShortPct = outerWeeklyPct;
  } else if (shortPcts.length > 0) {
    innerShortPct = Math.min(...shortPcts);
    outerWeeklyPct = innerShortPct;
  } else {
    outerWeeklyPct = 100;
    innerShortPct = 100;
  }

  const bottleneckPct = Math.min(outerWeeklyPct, innerShortPct);
  const nowMs = now.getTime();
  const hasExpiringCorePool = enabledPools.some((pool) =>
    isCorePoolExpiringSoon(pool, nowMs),
  );

  let severity: AccountRingMetrics["severity"] = "healthy";
  if (bottleneckPct <= 15) {
    severity = "danger";
  } else if (bottleneckPct < 35 || hasExpiringCorePool) {
    severity = "warning";
  }

  return {
    outerWeeklyPct,
    innerShortPct,
    bottleneckPct,
    severity,
    hasLiveData,
  };
}

/**
 * Select the highest-priority enabled credits pool for an account:
 * ai_credits (api) -> ag_ai_credits -> flow_credits (api before manual) -> fallbacks.
 */
export function resolveAccountCreditsPool(
  pools: QuotaPoolDto[],
): QuotaPoolDto | null {
  const enabled = pools.filter((pool) => pool.enabled);
  const byPredicate = (pred: (pool: QuotaPoolDto) => boolean) =>
    enabled.find(pred) ?? null;

  return (
    byPredicate((p) => p.poolKey === "ai_credits" && isRealPoolSource(p)) ??
    byPredicate((p) => p.poolKey === "ag_ai_credits" && isRealPoolSource(p)) ??
    byPredicate((p) => p.poolKey === "ag_ai_credits") ??
    byPredicate((p) => p.poolKey === "flow_credits" && isRealPoolSource(p)) ??
    byPredicate((p) => p.poolKey === "ai_credits") ??
    byPredicate((p) => p.poolKey === "flow_credits") ??
    byPredicate((p) => p.category === "credits" && isRealPoolSource(p)) ??
    byPredicate((p) => p.category === "credits")
  );
}

/**
 * Select the primary enabled Google Cloud credit pool for an account.
 */
export function resolveAccountCloudPool(
  pools: QuotaPoolDto[],
): QuotaPoolDto | null {
  const enabled = pools.filter((pool) => pool.enabled);
  return (
    enabled.find((p) => p.poolKey === "cloud_credit" && isRealPoolSource(p)) ??
    enabled.find((p) => p.poolKey === "cloud_credit") ??
    enabled.find(
      (p) => p.category === "cloud_credit" && isRealPoolSource(p),
    ) ??
    enabled.find((p) => p.category === "cloud_credit") ??
    null
  );
}
