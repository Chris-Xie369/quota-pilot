import { describe, expect, it } from "vitest";
import {
  computeAccountRingMetrics,
  isRealPoolSource,
  resolveAccountCloudPool,
  resolveAccountCreditsPool,
} from "@/lib/quota/hud-metrics";
import type { AccountDto, QuotaPoolDto } from "@/types/quota";

const NOW = new Date("2026-12-11T12:00:00.000Z");

function makePool(overrides: Partial<QuotaPoolDto>): QuotaPoolDto {
  return {
    id: overrides.id ?? "pool-1",
    accountId: overrides.accountId ?? "acc-1",
    category: overrides.category ?? "antigravity",
    layer: overrides.layer ?? "core",
    enabled: overrides.enabled ?? true,
    name: overrides.name ?? "Antigravity · Gemini 池",
    poolKey: overrides.poolKey ?? "ag_gemini",
    mode: overrides.mode ?? "status",
    status: overrides.status ?? "full",
    percentage: overrides.percentage ?? 100,
    remainingValue: overrides.remainingValue ?? null,
    totalValue: overrides.totalValue ?? null,
    unit: overrides.unit ?? null,
    quickStep: overrides.quickStep ?? null,
    quickStepSecondary: overrides.quickStepSecondary ?? null,
    resetType: overrides.resetType ?? "rolling_cooldown",
    cooldownHours: overrides.cooldownHours ?? 5,
    dailyResetTime: overrides.dailyResetTime ?? null,
    resetDayOfMonth: overrides.resetDayOfMonth ?? null,
    windowHours: overrides.windowHours ?? 5,
    windowLabel: overrides.windowLabel ?? "5h",
    nextResetAt: overrides.nextResetAt ?? null,
    alertDaysBeforeReset: overrides.alertDaysBeforeReset ?? 0,
    alertDismissedCycle: overrides.alertDismissedCycle ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    lastUpdatedBy: overrides.lastUpdatedBy ?? "api",
    updatedAt: overrides.updatedAt ?? "2026-12-11T11:00:00.000Z",
    ...overrides,
  };
}

function makeAccount(pools: QuotaPoolDto[] = []): AccountDto {
  return {
    id: "acc-1",
    accountKey: "alpha@gmail.com",
    name: "Alpha",
    emailHint: "alpha@gmail.com",
    chromeProfile: "Alpha",
    colorTag: "#3B82F6",
    planTier: "AI Pro",
    ecosystemTags: [],
    billingDay: 15,
    monthlyCost: 19.99,
    currency: "USD",
    billingProvider: null,
    billingAlertDismissedCycle: null,
    lastSyncedAt: "2026-12-11T11:00:00.000Z",
    syncStatus: "synced",
    lastSyncError: null,
    sortOrder: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-11T11:00:00.000Z",
    pools,
  };
}

describe("computeAccountRingMetrics", () => {
  it("returns safe defaults without NaN when an account has zero pools", () => {
    const metrics = computeAccountRingMetrics(makeAccount([]), NOW);
    expect(metrics).toEqual({
      outerWeeklyPct: 100,
      innerShortPct: 100,
      bottleneckPct: 100,
      severity: "healthy",
      hasLiveData: false,
    });
    expect(Number.isNaN(metrics.outerWeeklyPct)).toBe(false);
    expect(Number.isNaN(metrics.innerShortPct)).toBe(false);
    expect(Number.isNaN(metrics.bottleneckPct)).toBe(false);
  });

  it("falls back outerWeeklyPct to 5h minimum when only 5h pools exist", () => {
    const metrics = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "p1",
          poolKey: "gemini_web",
          category: "gemini",
          windowHours: 5,
          percentage: 80,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "p2",
          poolKey: "ag_gemini",
          category: "antigravity",
          windowHours: 5,
          percentage: 42,
          lastUpdatedBy: "api",
        }),
      ]),
      NOW,
    );

    expect(metrics).toEqual({
      outerWeeklyPct: 42,
      innerShortPct: 42,
      bottleneckPct: 42,
      severity: "healthy",
      hasLiveData: true,
    });
  });

  it("falls back innerShortPct to outerWeeklyPct when only 7d pools exist", () => {
    const metrics = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "p1",
          poolKey: "gemini_weekly",
          category: "gemini",
          windowHours: 168,
          cooldownHours: 168,
          windowLabel: "7d",
          percentage: 64,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "p2",
          poolKey: "ag_claude_weekly",
          category: "antigravity",
          windowHours: 168,
          cooldownHours: 168,
          windowLabel: "7d",
          percentage: 91,
          lastUpdatedBy: "api",
        }),
      ]),
      NOW,
    );

    expect(metrics).toEqual({
      outerWeeklyPct: 64,
      innerShortPct: 64,
      bottleneckPct: 64,
      severity: "healthy",
      hasLiveData: true,
    });
  });

  it("computes min(7d api), min(5h api), bottleneck, and severity thresholds", () => {
    const warningLowPct = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "w1",
          poolKey: "gemini_weekly",
          category: "gemini",
          windowHours: 168,
          cooldownHours: 168,
          percentage: 75,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "w2",
          poolKey: "ag_claude_weekly",
          category: "antigravity",
          windowHours: 168,
          cooldownHours: 168,
          percentage: 34,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "s1",
          poolKey: "gemini_web",
          category: "gemini",
          windowHours: 5,
          percentage: 88,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "s2",
          poolKey: "ag_gemini",
          category: "antigravity",
          windowHours: 5,
          percentage: 60,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "manual-ignored",
          poolKey: "ag_claude",
          category: "antigravity",
          windowHours: 5,
          percentage: 10,
          lastUpdatedBy: "manual",
        }),
      ]),
      NOW,
    );

    expect(warningLowPct).toEqual({
      outerWeeklyPct: 34,
      innerShortPct: 60,
      bottleneckPct: 34,
      severity: "warning",
      hasLiveData: true,
    });

    const dangerPct = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "w1",
          poolKey: "gemini_weekly",
          category: "gemini",
          windowHours: 168,
          cooldownHours: 168,
          percentage: 80,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "s1",
          poolKey: "ag_gemini",
          category: "antigravity",
          windowHours: 5,
          percentage: 15,
          lastUpdatedBy: "api",
        }),
      ]),
      NOW,
    );

    expect(dangerPct).toEqual({
      outerWeeklyPct: 80,
      innerShortPct: 15,
      bottleneckPct: 15,
      severity: "danger",
      hasLiveData: true,
    });

    const expiringCoreWarning = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "w1",
          poolKey: "gemini_weekly",
          category: "gemini",
          windowHours: 168,
          cooldownHours: 168,
          percentage: 90,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "c1",
          poolKey: "ai_credits",
          category: "credits",
          layer: "core",
          mode: "numeric",
          remainingValue: 400,
          totalValue: 1000,
          percentage: 40,
          resetType: "monthly_day",
          cooldownHours: null,
          windowHours: 720,
          windowLabel: "月度",
          alertDaysBeforeReset: 5,
          nextResetAt: "2026-12-13T12:00:00.000Z",
          lastUpdatedBy: "api",
        }),
      ]),
      NOW,
    );

    expect(expiringCoreWarning.bottleneckPct).toBe(90);
    expect(expiringCoreWarning.severity).toBe("warning");
  });

  it("treats auto_reset pools as real/live sources in mixed and all-auto_reset accounts", () => {
    expect(isRealPoolSource({ lastUpdatedBy: "api" })).toBe(true);
    expect(isRealPoolSource({ lastUpdatedBy: "auto_reset" })).toBe(true);
    expect(isRealPoolSource({ lastUpdatedBy: "manual" })).toBe(false);

    // Mixed 5h auto_reset (100%) + 7d api (40%) must keep 5h at 100% rather than falling back to 40%
    const mixed = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "w1",
          poolKey: "gemini_weekly",
          category: "gemini",
          windowHours: 168,
          cooldownHours: 168,
          windowLabel: "7d",
          percentage: 40,
          lastUpdatedBy: "api",
        }),
        makePool({
          id: "s1",
          poolKey: "gemini_web",
          category: "gemini",
          windowHours: 5,
          cooldownHours: 5,
          windowLabel: "5h",
          percentage: 100,
          lastUpdatedBy: "auto_reset",
        }),
      ]),
      NOW,
    );

    expect(mixed).toEqual({
      outerWeeklyPct: 40,
      innerShortPct: 100,
      bottleneckPct: 40,
      severity: "healthy",
      hasLiveData: true,
    });

    // Idle account whose pools all auto-reset must retain hasLiveData = true
    const allAutoReset = computeAccountRingMetrics(
      makeAccount([
        makePool({
          id: "w1",
          poolKey: "ag_gemini_weekly",
          category: "antigravity",
          windowHours: 168,
          cooldownHours: 168,
          windowLabel: "7d",
          percentage: 100,
          lastUpdatedBy: "auto_reset",
        }),
        makePool({
          id: "s1",
          poolKey: "ag_gemini",
          category: "antigravity",
          windowHours: 5,
          cooldownHours: 5,
          windowLabel: "5h",
          percentage: 100,
          lastUpdatedBy: "auto_reset",
        }),
      ]),
      NOW,
    );

    expect(allAutoReset).toEqual({
      outerWeeklyPct: 100,
      innerShortPct: 100,
      bottleneckPct: 100,
      severity: "healthy",
      hasLiveData: true,
    });
  });
});

describe("resolveAccountCreditsPool & resolveAccountCloudPool", () => {
  it("prioritizes ai_credits (api) -> ag_ai_credits -> flow_credits (api before manual)", () => {
    const flowManual = makePool({
      id: "flow-manual",
      poolKey: "flow_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 200,
      lastUpdatedBy: "manual",
    });
    const flowApi = makePool({
      id: "flow-api",
      poolKey: "flow_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 500,
      lastUpdatedBy: "api",
    });
    const agCredits = makePool({
      id: "ag-credits",
      poolKey: "ag_ai_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 300,
      lastUpdatedBy: "api",
    });
    const aiCreditsManual = makePool({
      id: "ai-manual",
      poolKey: "ai_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 100,
      lastUpdatedBy: "manual",
    });
    const aiCreditsApi = makePool({
      id: "ai-api",
      poolKey: "ai_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 1000,
      lastUpdatedBy: "api",
    });

    expect(
      resolveAccountCreditsPool([flowManual, flowApi, agCredits, aiCreditsApi])?.id,
    ).toBe("ai-api");

    expect(
      resolveAccountCreditsPool([flowManual, flowApi, agCredits, aiCreditsManual])?.id,
    ).toBe("ag-credits");

    expect(resolveAccountCreditsPool([flowManual, flowApi])?.id).toBe("flow-api");
    expect(resolveAccountCreditsPool([flowManual])?.id).toBe("flow-manual");
    expect(resolveAccountCreditsPool([])).toBeNull();

    // Auto-reset ai_credits must retain top priority over manual ag_ai_credits / flow_credits
    const aiCreditsAutoReset = makePool({
      id: "ai-auto-reset",
      poolKey: "ai_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 1000,
      lastUpdatedBy: "auto_reset",
    });
    const agCreditsManual = makePool({
      id: "ag-manual",
      poolKey: "ag_ai_credits",
      category: "credits",
      mode: "numeric",
      remainingValue: 250,
      lastUpdatedBy: "manual",
    });
    expect(
      resolveAccountCreditsPool([flowManual, agCreditsManual, aiCreditsAutoReset])
        ?.id,
    ).toBe("ai-auto-reset");
  });

  it("resolves enabled cloud_credit pool cleanly including auto_reset priority", () => {
    const disabledCloud = makePool({
      id: "cloud-disabled",
      poolKey: "cloud_credit",
      category: "cloud_credit",
      enabled: false,
      mode: "numeric",
      remainingValue: 10,
      lastUpdatedBy: "api",
    });
    const cloudManual = makePool({
      id: "cloud-manual",
      poolKey: "cloud_credit",
      category: "cloud_credit",
      mode: "numeric",
      remainingValue: 10,
      lastUpdatedBy: "manual",
    });
    const cloudAutoReset = makePool({
      id: "cloud-auto-reset",
      poolKey: "cloud_credit",
      category: "cloud_credit",
      mode: "numeric",
      remainingValue: 10,
      lastUpdatedBy: "auto_reset",
    });

    expect(resolveAccountCloudPool([disabledCloud])).toBeNull();
    expect(resolveAccountCloudPool([disabledCloud, cloudManual])?.id).toBe(
      "cloud-manual",
    );
    expect(
      resolveAccountCloudPool([cloudManual, cloudAutoReset])?.id,
    ).toBe("cloud-auto-reset");
  });
});
