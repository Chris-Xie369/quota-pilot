import { describe, expect, it } from "vitest";
import { computeRecommendations } from "@/lib/quota/recommender";
import type { AccountDto, AppSettingDto, QuotaPoolDto } from "@/types/quota";

const BASE_SETTINGS: AppSettingDto = {
  id: "default",
  defaultResetAlertDays: 5,
  billingAlertDays: 3,
  expiringSoonHours: 3,
  updatedAt: "2026-12-10T10:00:00.000Z",
};

function makePool(overrides: Partial<QuotaPoolDto>): QuotaPoolDto {
  return {
    id: overrides.id ?? "pool-1",
    accountId: overrides.accountId ?? "acc-1",
    category: overrides.category ?? "antigravity",
    layer: "core",
    enabled: true,
    name: overrides.name ?? "Antigravity · Gemini 池",
    poolKey: overrides.poolKey ?? "ag_gemini",
    mode: "status",
    status: "full",
    percentage: overrides.percentage ?? null,
    remainingValue: null,
    totalValue: null,
    unit: null,
    quickStep: null,
    quickStepSecondary: null,
    resetType: "rolling_cooldown",
    cooldownHours: 5,
    dailyResetTime: null,
    resetDayOfMonth: null,
    windowHours: overrides.windowHours ?? 5,
    windowLabel: overrides.windowLabel ?? "5h",
    nextResetAt: null,
    alertDaysBeforeReset: 0,
    alertDismissedCycle: null,
    sortOrder: 0,
    lastUpdatedBy: "manual",
    updatedAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

function makeAccount(
  id: string,
  name: string,
  sortOrder: number,
  pools: QuotaPoolDto[],
): AccountDto {
  return {
    id,
    accountKey: null,
    name,
    emailHint: null,
    chromeProfile: `${name} Profile`,
    colorTag: "#3B82F6",
    planTier: "AI Pro",
    ecosystemTags: [],
    billingDay: 15,
    monthlyCost: 19.99,
    currency: "USD",
    billingProvider: null,
    billingAlertDismissedCycle: null,
    lastSyncedAt: null,
    syncStatus: "manual",
    lastSyncError: null,
    sortOrder,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    pools,
  };
}

describe("computeRecommendations", () => {
  it("keeps Antigravity usable when the separate Google web session needs login", () => {
    const gem = makeAccount("a", "Gem user", 0, [makePool({ category: "gemini", poolKey: "gemini_web", percentage: 72 })]);
    const ag = makeAccount("b", "AG user", 1, [
      makePool({ category: "antigravity", poolKey: "ag_gemini", percentage: 57, lastUpdatedBy: "api" }),
      makePool({ category: "gemini", poolKey: "gemini_web", percentage: 100 }),
    ]);
    ag.syncStatus = "needs_login";
    expect(computeRecommendations([gem, ag], BASE_SETTINGS).map(r => [r.sceneKey, r.best?.accountId]))
      .toEqual([["ag_gemini", "b"], ["gemini_web", "a"]]);
  });
  it("recommends one usable Gemini account, respecting weekly limits and failed sync", () => {
    const accounts = [0, 1, 2].map(i => makeAccount(String(i), "user" + i, i, [
      makePool({ category: "gemini", poolKey: "gemini_web", percentage: i === 2 ? 60 : 100 }),
      makePool({ category: "gemini", poolKey: "gemini_weekly", percentage: i === 0 ? 0 : 80, windowHours: 168 }),
    ]));
    accounts[1]!.syncStatus = "needs_login";
    const recs = computeRecommendations(accounts, BASE_SETTINGS);
    expect(recs.map(r => r.best?.accountName)).toEqual(["user2"]);
    expect(recs[0]?.best?.percentage).toBe(60);
  });

  it("waits for both exhausted Gemini windows to recover", () => {
    const recs = computeRecommendations([makeAccount("1", "A", 0, [
      makePool({ category: "gemini", poolKey: "gemini_web", percentage: 0, nextResetAt: "2027-01-01T05:00:00Z" }),
      makePool({ category: "gemini", poolKey: "gemini_weekly", percentage: 0, nextResetAt: "2027-01-04T05:00:00Z" }),
    ])], BASE_SETTINGS, new Date("2027-01-01T00:00:00Z"));
    expect(recs[0]?.fastestRecovery?.nextResetAt).toBe("2027-01-04T05:00:00Z");
  });
  it("prioritizes expiringSoon full/half accounts over non-expiring full accounts", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");

    const accounts: AccountDto[] = [
      makeAccount("acc-1", "主号", 0, [
        makePool({
          id: "p1",
          accountId: "acc-1",
          status: "full",
          nextResetAt: null,
        }),
      ]),
      makeAccount("acc-2", "副号", 1, [
        makePool({
          id: "p2",
          accountId: "acc-2",
          status: "half",
          // 1.5h left (within 3h expiringSoon window)
          nextResetAt: "2026-12-10T11:30:00.000Z",
        }),
      ]),
    ];

    const recs = computeRecommendations(accounts, BASE_SETTINGS, now);
    expect(recs).toHaveLength(1);
    expect(recs[0]?.best?.accountName).toBe("副号");
    expect(recs[0]?.best?.expiringSoon).toBe(true);
    expect(recs[0]?.fastestRecovery).toBeNull();
  });

  it("filters out limited accounts and sorts by capacity (full > half > low)", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");

    const accounts: AccountDto[] = [
      makeAccount("acc-1", "限流号", 0, [
        makePool({
          id: "p1",
          accountId: "acc-1",
          status: "limited",
          nextResetAt: "2026-12-10T12:00:00.000Z",
        }),
      ]),
      makeAccount("acc-2", "紧张号", 1, [
        makePool({
          id: "p2",
          accountId: "acc-2",
          status: "low",
          nextResetAt: "2026-12-10T11:00:00.000Z", // low does NOT qualify for expiringSoon priority
        }),
      ]),
      makeAccount("acc-3", "半血号", 2, [
        makePool({
          id: "p3",
          accountId: "acc-3",
          status: "half",
          nextResetAt: "2026-12-10T14:30:00.000Z", // > 3h
        }),
      ]),
    ];

    const recs = computeRecommendations(accounts, BASE_SETTINGS, now);
    expect(recs[0]?.best?.accountName).toBe("半血号");
    expect(recs[0]?.best?.expiringSoon).toBe(false);
  });

  it("returns fastestRecovery fallback when all accounts in a scene are limited", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");

    const accounts: AccountDto[] = [
      makeAccount("acc-1", "慢号", 0, [
        makePool({
          id: "p1",
          accountId: "acc-1",
          status: "limited",
          nextResetAt: "2026-12-10T14:00:00.000Z",
        }),
      ]),
      makeAccount("acc-2", "快解封号", 1, [
        makePool({
          id: "p2",
          accountId: "acc-2",
          status: "limited",
          nextResetAt: "2026-12-10T10:45:00.000Z",
        }),
      ]),
    ];

    const recs = computeRecommendations(accounts, BASE_SETTINGS, now);
    expect(recs[0]?.best).toBeNull();
    expect(recs[0]?.fastestRecovery).toMatchObject({
      accountName: "快解封号",
      nextResetAt: "2026-12-10T10:45:00.000Z",
    });
  });

  it("ranks exact percentages accurately (98% beats 65%)", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const accounts: AccountDto[] = [
      makeAccount("acc-1", "65%号", 0, [
        makePool({ id: "p1", accountId: "acc-1", status: "half", percentage: 65 }),
      ]),
      makeAccount("acc-2", "98%号", 1, [
        makePool({ id: "p2", accountId: "acc-2", status: "full", percentage: 98 }),
      ]),
    ];

    const recs = computeRecommendations(accounts, BASE_SETTINGS, now);
    expect(recs[0]?.best?.accountName).toBe("98%号");
    expect(recs[0]?.best?.percentage).toBe(98);
  });
});
