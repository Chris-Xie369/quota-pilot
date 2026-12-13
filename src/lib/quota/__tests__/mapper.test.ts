import { describe, expect, it } from "vitest";
import { mapAccountToDto, parseEcosystemTags } from "@/lib/quota/mapper";
import { formatCountdown, formatCurrency, getDaysUntilBilling } from "@/lib/utils";

describe("parseEcosystemTags", () => {
  it("parses valid JSON array of tags", () => {
    expect(parseEcosystemTags('["☁️ 主力云盘","💼 Workspace"]')).toEqual([
      "☁️ 主力云盘",
      "💼 Workspace",
    ]);
  });

  it("returns empty array for malformed or non-array inputs", () => {
    expect(parseEcosystemTags(null)).toEqual([]);
    expect(parseEcosystemTags("not-json")).toEqual([]);
    expect(parseEcosystemTags('{"a":1}')).toEqual([]);
  });
});

describe("mapAccountToDto", () => {
  it("maps Prisma record and sorts pools by sortOrder", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const dto = mapAccountToDto({
      id: "acc-1",
      accountKey: "work@gmail.com",
      name: "主号-工作",
      emailHint: "work***@gmail.com",
      chromeProfile: "Work",
      colorTag: "#3B82F6",
      planTier: "AI Ultra",
      ecosystemTagsJson: '["☁️ 主力云盘"]',
      billingDay: 15,
      renewalDate: null,
      expiryDate: null,
      monthlyCost: 249.99,
      currency: "USD",
      billingProvider: "Apple App Store",
      billingAlertDismissedCycle: null,
      lastSyncedAt: now,
      syncStatus: "synced",
      lastSyncError: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
      pools: [
        {
          id: "p-2",
          accountId: "acc-1",
          category: "credits",
          layer: "core",
          enabled: true,
          name: "Flow Credits",
          poolKey: "flow_credits",
          mode: "numeric",
          status: null,
          percentage: 73.6,
          remainingValue: 18400,
          totalValue: 25000,
          unit: "Credits",
          quickStep: 50,
          quickStepSecondary: 100,
          resetType: "monthly_day",
          cooldownHours: null,
          dailyResetTime: null,
          resetDayOfMonth: 15,
          windowHours: 720,
          windowLabel: "月度",
          nextResetAt: now,
          alertDaysBeforeReset: 5,
          alertDismissedCycle: null,
          sortOrder: 3,
          lastUpdatedBy: "manual",
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "p-1",
          accountId: "acc-1",
          category: "gemini",
          layer: "core",
          enabled: true,
          name: "Gemini 网页端",
          poolKey: "gemini_web",
          mode: "status",
          status: "full",
          percentage: 100,
          remainingValue: null,
          totalValue: null,
          unit: null,
          quickStep: null,
          quickStepSecondary: null,
          resetType: "rolling_cooldown",
          cooldownHours: 5,
          dailyResetTime: null,
          resetDayOfMonth: null,
          windowHours: 5,
          windowLabel: "5h",
          nextResetAt: null,
          alertDaysBeforeReset: 0,
          alertDismissedCycle: null,
          sortOrder: 0,
          lastUpdatedBy: "manual",
          createdAt: now,
          updatedAt: now,
        },
      ],
    });

    expect(dto.ecosystemTags).toEqual(["☁️ 主力云盘"]);
    expect(dto.billingProvider).toBe("Apple App Store");
    expect(dto.pools.map((p) => p.poolKey)).toEqual(["gemini_web", "flow_credits"]);
    expect(dto.pools[1]?.nextResetAt).toBe(now.toISOString());
  });
});

describe("formatting utilities", () => {
  it("formats countdown for hours, days, and expired timestamps", () => {
    const base = new Date("2026-12-10T10:00:00.000Z");
    expect(formatCountdown("2026-12-10T12:15:00.000Z", base)).toBe("2小时15分后重置");
    expect(formatCountdown("2026-12-14T10:00:00.000Z", base, "后清零")).toBe("4天后清零");
    expect(formatCountdown("2026-12-10T09:59:00.000Z", base)).toBe("已到期");
  });

  it("computes days until billing and formats currency", () => {
    const base = new Date(2026, 11, 10, 12, 0, 0);
    expect(getDaysUntilBilling(15, base)).toBe(5);
    expect(getDaysUntilBilling(10, base)).toBe(0);
    expect(formatCurrency(19.99, "USD")).toBe("$19.99");
    expect(formatCurrency(100, "CNY")).toBe("¥100");
  });
});
