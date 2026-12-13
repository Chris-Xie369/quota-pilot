import { subscriptionDue } from "@/lib/quota/alerts";
import { resolvePoolPercentage } from "@/lib/quota/pace";
import type {
  AccountDto,
  AppSettingDto,
  QuotaPoolDto,
  RecommendationCandidate,
  RecommendationItem,
} from "@/types/quota";

interface SceneEntry {
  account: AccountDto;
  pool: QuotaPoolDto;
}

const PREFERRED_SCENE_ORDER = ["ag_gemini", "ag_claude", "gemini_web"];

function getPoolCapacityScore(pool: QuotaPoolDto): number {
  return resolvePoolPercentage(pool);
}

function isPoolAvailable(pool: QuotaPoolDto): boolean {
  if (!pool.enabled) return false;
  if (pool.mode === "status") {
    if (pool.percentage !== null && pool.percentage !== undefined) {
      return pool.percentage > 0 && pool.status !== "limited";
    }
    return pool.status !== "limited";
  }
  return (pool.remainingValue ?? 0) > 0;
}

function isExpiringSoonCandidate(
  pool: QuotaPoolDto,
  msUntilReset: number | null,
  expiringSoonWindowMs: number,
): boolean {
  if (msUntilReset === null || msUntilReset <= 0 || msUntilReset > expiringSoonWindowMs) {
    return false;
  }
  return resolvePoolPercentage(pool) >= 50;
}

// Both windows must permit use. When both are exhausted, the later reset wins.
function scenePools(account: AccountDto): QuotaPoolDto[] {
  const groups = new Map<string, QuotaPoolDto[]>();
  for (const pool of account.pools) {
    if (!pool.enabled || (pool.category !== "antigravity" && pool.category !== "gemini")) continue;
    const key = pool.poolKey === "gemini_weekly" ? "gemini_web" : pool.poolKey.replace(/_weekly$/, "");
    const group = groups.get(key) ?? [];
    group.push(pool);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, pools]) => {
    const blocked = pools.filter(p => !isPoolAvailable(p));
    const limiting = blocked.length
      ? blocked.sort((a, b) => (b.nextResetAt ? Date.parse(b.nextResetAt) : Infinity) -
          (a.nextResetAt ? Date.parse(a.nextResetAt) : Infinity))[0]!
      : pools.sort((a, b) => getPoolCapacityScore(a) - getPoolCapacityScore(b))[0]!;
    return { ...limiting, poolKey: key };
  });
}

export function computeRecommendations(
  accounts: AccountDto[],
  settings: AppSettingDto,
  now: Date = new Date(),
): RecommendationItem[] {
  const sortedAccounts = [...accounts].sort((a, b) => a.sortOrder - b.sortOrder);
  const sceneMap = new Map<string, { label: string; category: string; entries: SceneEntry[] }>();

  for (const account of sortedAccounts) {
    const googleUnavailable = ["error", "needs_login", "stale"].includes(account.syncStatus);
    if (account.expiryDate && (subscriptionDue(account, now)?.days ?? 0) < 0) continue;
    for (const pool of scenePools(account)) {
      if (pool.category === "gemini" && googleUnavailable) continue;

      const existing = sceneMap.get(pool.poolKey);
      if (existing) {
        existing.entries.push({ account, pool });
      } else {
        sceneMap.set(pool.poolKey, {
          label: pool.name,
          category: pool.category,
          entries: [{ account, pool }],
        });
      }
    }
  }

  const orderedKeys = Array.from(sceneMap.keys()).sort((a, b) => {
    const idxA = PREFERRED_SCENE_ORDER.indexOf(a);
    const idxB = PREFERRED_SCENE_ORDER.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;

    const catA = sceneMap.get(a)?.category ?? "";
    const catB = sceneMap.get(b)?.category ?? "";
    if (catA === "antigravity" && catB !== "antigravity") return -1;
    if (catA !== "antigravity" && catB === "antigravity") return 1;
    return 0;
  });

  const expiringSoonWindowMs = Math.max(1, settings.expiringSoonHours) * 3_600_000;
  const nowMs = now.getTime();

  return orderedKeys.map((sceneKey) => {
    const group = sceneMap.get(sceneKey)!;
    const available = group.entries
      .filter(({ pool }) => isPoolAvailable(pool))
      .map(({ account, pool }) => {
        const resetMs = pool.nextResetAt ? new Date(pool.nextResetAt).getTime() : null;
        const msUntilReset =
          resetMs !== null && !Number.isNaN(resetMs) && resetMs > nowMs
            ? resetMs - nowMs
            : null;
        const capacityScore = getPoolCapacityScore(pool);
        const expiringSoon = isExpiringSoonCandidate(
          pool,
          msUntilReset,
          expiringSoonWindowMs,
        );

        return {
          account,
          pool,
          msUntilReset,
          capacityScore,
          expiringSoon,
        };
      })
      .sort((a, b) => {
        if (a.expiringSoon !== b.expiringSoon) {
          return a.expiringSoon ? -1 : 1;
        }
        if (a.expiringSoon && b.expiringSoon) {
          const msA = a.msUntilReset ?? Number.POSITIVE_INFINITY;
          const msB = b.msUntilReset ?? Number.POSITIVE_INFINITY;
          if (msA !== msB) return msA - msB;
        }
        if (a.capacityScore !== b.capacityScore) {
          return b.capacityScore - a.capacityScore;
        }
        if (a.msUntilReset !== null && b.msUntilReset !== null) {
          if (a.msUntilReset !== b.msUntilReset) return a.msUntilReset - b.msUntilReset;
        } else if (a.msUntilReset !== null) {
          return -1;
        } else if (b.msUntilReset !== null) {
          return 1;
        }
        return a.account.sortOrder - b.account.sortOrder;
      });

    if (available.length > 0) {
      const winner = available[0];
      const best: RecommendationCandidate = {
        accountId: winner.account.id,
        accountName: winner.account.name,
        colorTag: winner.account.colorTag,
        chromeProfile: winner.account.chromeProfile,
        poolId: winner.pool.id,
        poolKey: winner.pool.poolKey,
        poolName: winner.pool.name,
        status: winner.pool.status,
        percentage: winner.capacityScore,
        nextResetAt: winner.pool.nextResetAt,
        expiringSoon: winner.expiringSoon,
      };
      return {
        sceneKey,
        sceneLabel: group.label,
        best,
        fastestRecovery: null,
      };
    }

    const recoveryCandidates = group.entries
      .map(({ account, pool }) => {
        if (!pool.nextResetAt) return null;
        const resetMs = new Date(pool.nextResetAt).getTime();
        if (Number.isNaN(resetMs) || resetMs <= nowMs) return null;
        return {
          accountName: account.name,
          colorTag: account.colorTag,
          chromeProfile: account.chromeProfile,
          nextResetAt: pool.nextResetAt,
          resetMs,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => a.resetMs - b.resetMs);

    const fastest = recoveryCandidates[0] ?? null;

    return {
      sceneKey,
      sceneLabel: group.label,
      best: null,
      fastestRecovery: fastest
        ? {
            accountName: fastest.accountName,
            colorTag: fastest.colorTag,
            chromeProfile: fastest.chromeProfile,
            nextResetAt: fastest.nextResetAt,
          }
        : null,
    };
  });
}
