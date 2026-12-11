import { describe, expect, it } from "vitest";
import {
  filterAccountPoolsForHudTab,
  formatBillingSummary,
  pickPilotCallouts,
} from "@/components/hud/types";
import type {
  AccountDto,
  QuotaPoolDto,
  RecommendationItem,
} from "@/types/quota";

function makePool(overrides: Partial<QuotaPoolDto>): QuotaPoolDto {
  return {
    id: overrides.id ?? "pool-1",
    accountId: overrides.accountId ?? "acc-1",
    category: overrides.category ?? "gemini",
    layer: overrides.layer ?? "core",
    enabled: overrides.enabled ?? true,
    name: overrides.name ?? "Gemini 网页端",
    poolKey: overrides.poolKey ?? "gemini_web",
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
    updatedAt: overrides.updatedAt ?? "2026-12-11T00:00:00.000Z",
  };
}

function makeAccount(overrides: Partial<AccountDto>): AccountDto {
  return {
    id: overrides.id ?? "acc-1",
    accountKey: overrides.accountKey ?? "alpha@gmail.com",
    name: overrides.name ?? "主力号",
    emailHint: overrides.emailHint ?? "alpha@gmail.com",
    chromeProfile: overrides.chromeProfile ?? null,
    colorTag: overrides.colorTag ?? "#06B6D4",
    planTier: overrides.planTier ?? "AI Pro",
    ecosystemTags: overrides.ecosystemTags ?? [],
    billingDay: overrides.billingDay ?? null,
    monthlyCost: overrides.monthlyCost ?? null,
    currency: overrides.currency ?? "USD",
    billingProvider: overrides.billingProvider ?? null,
    billingAlertDismissedCycle: overrides.billingAlertDismissedCycle ?? null,
    lastSyncedAt: overrides.lastSyncedAt ?? "2026-12-11T00:00:00.000Z",
    syncStatus: overrides.syncStatus ?? "synced",
    lastSyncError: overrides.lastSyncError ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    createdAt: overrides.createdAt ?? "2026-12-11T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-11T00:00:00.000Z",
    pools: overrides.pools ?? [],
  };
}

describe("filterAccountPoolsForHudTab", () => {
  it("keeps enabled core/real non-benefit pools in priority order for 'all', 'gemini', and 'agy'", () => {
    const pools: QuotaPoolDto[] = [
      makePool({
        id: "p-cloud",
        category: "cloud_credit",
        poolKey: "cloud_credit",
        name: "Cloud 赠金",
        mode: "numeric",
        remainingValue: 10,
        totalValue: 10,
        unit: "USD",
      }),
      makePool({
        id: "p-credits",
        category: "credits",
        poolKey: "ai_credits",
        name: "AI Credits",
        mode: "numeric",
        remainingValue: 1000,
        totalValue: 1000,
        unit: "Credits",
      }),
      makePool({
        id: "p-ag-claude",
        category: "antigravity",
        poolKey: "ag_claude",
        name: "AG Claude",
      }),
      makePool({
        id: "p-gemini-weekly",
        category: "gemini",
        poolKey: "gemini_weekly",
        name: "Gemini 7d",
        windowHours: 168,
        windowLabel: "7d",
      }),
      makePool({
        id: "p-gemini-web",
        category: "gemini",
        poolKey: "gemini_web",
        name: "Gemini 5h",
      }),
      makePool({
        id: "p-ag-gemini",
        category: "antigravity",
        poolKey: "ag_gemini",
        name: "AG Gemini",
      }),
      makePool({
        id: "p-colab",
        category: "colab",
        layer: "optional",
        poolKey: "colab_cu",
        name: "Colab CU",
        lastUpdatedBy: "manual",
      }),
      makePool({
        id: "p-manual-opt",
        category: "daily_feature",
        layer: "optional",
        poolKey: "image_gen",
        name: "图片生成",
        lastUpdatedBy: "manual",
      }),
      makePool({
        id: "p-disabled",
        category: "gemini",
        poolKey: "gemini_disabled",
        name: "已禁用池",
        enabled: false,
      }),
    ];

    const allKeys = filterAccountPoolsForHudTab(pools, "all").map((p) => p.poolKey);
    expect(allKeys).toEqual([
      "gemini_web",
      "gemini_weekly",
      "ag_gemini",
      "ag_claude",
    ]);

    const geminiKeys = filterAccountPoolsForHudTab(pools, "gemini").map(
      (p) => p.poolKey,
    );
    expect(geminiKeys).toEqual(["gemini_web", "gemini_weekly"]);

    const agyKeys = filterAccountPoolsForHudTab(pools, "agy").map((p) => p.poolKey);
    expect(agyKeys).toEqual(["ag_gemini", "ag_claude"]);

    const benefitKeys = filterAccountPoolsForHudTab(pools, "benefits").map(
      (p) => p.poolKey,
    );
    expect(benefitKeys).toEqual(["ai_credits", "cloud_credit", "colab_cu"]);
  });

  it("returns empty array when account has zero pools matching the filter", () => {
    const geminiOnly = [
      makePool({
        id: "p-1",
        category: "gemini",
        poolKey: "gemini_web",
      }),
    ];

    expect(filterAccountPoolsForHudTab(geminiOnly, "agy")).toEqual([]);
    expect(filterAccountPoolsForHudTab([], "all")).toEqual([]);
  });
});

describe("formatBillingSummary", () => {
  const now = new Date("2026-12-10T12:00:00");

  it("formats carrier/store billing provider when monthlyCost is null", () => {
    const jioAccount = makeAccount({
      billingProvider: "Jio",
      monthlyCost: null,
      billingDay: null,
    });

    expect(formatBillingSummary(jioAccount, now)).toEqual({
      text: "代付 · Jio",
      urgent: false,
    });
  });

  it("formats upcoming renewal countdown with cost and flags <= 7 days as urgent", () => {
    const urgentAccount = makeAccount({
      billingDay: 15,
      monthlyCost: 99.99,
      currency: "USD",
    });
    expect(formatBillingSummary(urgentAccount, now)).toEqual({
      text: "5d 续费 · $99.99",
      urgent: true,
    });

    const boundaryUrgent = makeAccount({
      billingDay: 17,
      monthlyCost: 19.99,
      currency: "USD",
    });
    expect(formatBillingSummary(boundaryUrgent, now)).toEqual({
      text: "7d 续费 · $19.99",
      urgent: true,
    });

    const relaxedAccount = makeAccount({
      billingDay: 18,
      monthlyCost: 19.99,
      currency: "USD",
    });
    expect(formatBillingSummary(relaxedAccount, now)).toEqual({
      text: "8d 续费 · $19.99",
      urgent: false,
    });
  });

  it("returns null when no billing day, cost, or provider is configured", () => {
    const emptyBilling = makeAccount({
      billingProvider: null,
      billingDay: null,
      monthlyCost: null,
    });

    expect(formatBillingSummary(emptyBilling, now)).toBeNull();
  });
});

describe("pickPilotCallouts", () => {
  const accounts: AccountDto[] = [
    makeAccount({
      id: "acc-main",
      name: "主力号",
      emailHint: "alpha@gmail.com",
      colorTag: "#06B6D4",
    }),
    makeAccount({
      id: "acc-alt",
      name: "备用号",
      emailHint: "dev@gmail.com",
      colorTag: "#10B981",
    }),
    makeAccount({
      id: "acc-studio",
      name: "工作室",
      emailHint: "studio@gmail.com",
      colorTag: "#8B5CF6",
    }),
  ];

  it("caps output at 2 pills, preferring Gemini Web + Antigravity and resolving emailHint", () => {
    const recommendations: RecommendationItem[] = [
      {
        sceneKey: "ag_gemini",
        sceneLabel: "Antigravity · Gemini",
        best: {
          accountId: "acc-main",
          accountName: "主力号",
          colorTag: "#06B6D4",
          chromeProfile: null,
          poolId: "pool-ag-gem",
          poolKey: "ag_gemini",
          poolName: "Antigravity · Gemini",
          status: "full",
          percentage: 92,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
      {
        sceneKey: "ag_claude",
        sceneLabel: "Antigravity · Claude",
        best: {
          accountId: "acc-studio",
          accountName: "工作室",
          colorTag: "#8B5CF6",
          chromeProfile: null,
          poolId: "pool-ag-cld",
          poolKey: "ag_claude",
          poolName: "Antigravity · Claude",
          status: "full",
          percentage: 85,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
      {
        sceneKey: "gemini_web",
        sceneLabel: "Gemini 网页端",
        best: {
          accountId: "acc-alt",
          accountName: "备用号",
          colorTag: "#10B981",
          chromeProfile: null,
          poolId: "pool-gem",
          poolKey: "gemini_web",
          poolName: "Gemini 网页端",
          status: "full",
          percentage: 88,
          nextResetAt: "2026-12-10T15:00:00.000Z",
          expiringSoon: true,
        },
        fastestRecovery: null,
      },
    ];

    const pills = pickPilotCallouts(recommendations, accounts);
    expect(pills).toHaveLength(2);
    expect(pills[0]).toMatchObject({
      sceneKey: "gemini_web",
      prefix: "Gem",
      accountId: "acc-alt",
      accountName: "备用号",
      emailHint: "dev@gmail.com",
      expiringSoon: true,
      label: "Gem→备用号",
    });
    expect(pills[1]).toMatchObject({
      sceneKey: "ag_gemini",
      prefix: "AG",
      accountId: "acc-main",
      accountName: "主力号",
      emailHint: "alpha@gmail.com",
      expiringSoon: false,
      label: "AG→主力号",
    });
  });

  it("ignores scenes with null best recommendation and handles single or AG-only pools", () => {
    const agOnly: RecommendationItem[] = [
      {
        sceneKey: "gemini_web",
        sceneLabel: "Gemini 网页端",
        best: null,
        fastestRecovery: {
          accountName: "主力号",
          colorTag: "#06B6D4",
          chromeProfile: null,
          nextResetAt: "2026-12-10T14:00:00.000Z",
        },
      },
      {
        sceneKey: "ag_gemini",
        sceneLabel: "Antigravity · Gemini",
        best: {
          accountId: "acc-main",
          accountName: "主力号",
          colorTag: "#06B6D4",
          chromeProfile: null,
          poolId: "pool-ag-gem",
          poolKey: "ag_gemini",
          poolName: "Antigravity · Gemini",
          status: "full",
          percentage: 90,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
      {
        sceneKey: "ag_claude",
        sceneLabel: "Antigravity · Claude",
        best: {
          accountId: "acc-alt",
          accountName: "备用号",
          colorTag: "#10B981",
          chromeProfile: null,
          poolId: "pool-ag-cld",
          poolKey: "ag_claude",
          poolName: "Antigravity · Claude",
          status: "half",
          percentage: 60,
          nextResetAt: null,
          expiringSoon: false,
        },
        fastestRecovery: null,
      },
    ];

    const pills = pickPilotCallouts(agOnly, accounts);
    expect(pills).toHaveLength(2);
    expect(pills.map((p) => p.sceneKey)).toEqual(["ag_gemini", "ag_claude"]);
    expect(pills[0].emailHint).toBe("alpha@gmail.com");
    expect(pills[1].emailHint).toBe("dev@gmail.com");
  });
});
