import { describe, expect, it } from "vitest";
import { computeAlerts } from "@/lib/quota/alerts";
import type { AccountDto, AppSettingDto, QuotaPoolDto } from "@/types/quota";

const TZ = "Asia/Shanghai";

const BASE_SETTINGS: AppSettingDto = {
  id: "default",
  defaultResetAlertDays: 5,
  billingAlertDays: 3,
  expiringSoonHours: 3,
  updatedAt: "2026-12-10T04:00:00.000Z",
};

function makeNumericPool(overrides: Partial<QuotaPoolDto>): QuotaPoolDto {
  return {
    id: overrides.id ?? "pool-flow",
    accountId: overrides.accountId ?? "acc-1",
    category: "credits",
    layer: "core",
    enabled: true,
    name: overrides.name ?? "Google Flow Credits",
    poolKey: overrides.poolKey ?? "flow_credits",
    mode: "numeric",
    status: null,
    percentage: null,
    remainingValue: 650,
    totalValue: 1000,
    unit: "Credits",
    quickStep: 50,
    quickStepSecondary: 100,
    resetType: "monthly_day",
    cooldownHours: null,
    dailyResetTime: null,
    resetDayOfMonth: 12,
    windowHours: 720,
    windowLabel: "月度",
    nextResetAt: "2026-12-12T16:00:00.000Z",
    alertDaysBeforeReset: 5,
    alertDismissedCycle: null,
    sortOrder: 3,
    lastUpdatedBy: "manual",
    updatedAt: "2026-12-10T04:00:00.000Z",
    ...overrides,
  };
}

function makeAccount(overrides: Partial<AccountDto>): AccountDto {
  return {
    id: "acc-1",
    accountKey: null,
    name: "副号-开发",
    emailHint: null,
    chromeProfile: "Dev",
    colorTag: "#10B981",
    planTier: "AI Pro",
    ecosystemTags: ["🛠️ 纯工具号"],
    billingDay: 12,
    monthlyCost: 19.99,
    currency: "USD",
    billingProvider: null,
    billingAlertDismissedCycle: null,
    lastSyncedAt: null,
    syncStatus: "manual",
    lastSyncError: null,
    sortOrder: 0,
    createdAt: "2026-12-10T04:00:00.000Z",
    updatedAt: "2026-12-10T04:00:00.000Z",
    pools: [],
    ...overrides,
  };
}

describe("computeAlerts", () => {
  it("uses exact local calendar days and never repeats a past renewal monthly", () => {
    const now = new Date("2026-12-10T17:00:00Z");
    expect(computeAlerts([makeAccount({ renewalDate: "2027-12-12" })], BASE_SETTINGS, now, TZ)).toEqual([]);
    expect(computeAlerts([makeAccount({ renewalDate: "2026-11-12" })], BASE_SETTINGS, now, TZ)).toEqual([]);
    const expiry = makeAccount({ expiryDate: "2026-12-11" });
    expect(computeAlerts([expiry], BASE_SETTINGS, now, TZ)[0]?.title).toContain("今日到期");
    expiry.billingAlertDismissedCycle = "2026-12-11";
    expect(computeAlerts([expiry], BASE_SETTINGS, now, TZ)).toEqual([]);
  });
  it("triggers reset_expiring and billing_due alerts within thresholds", () => {
    // 2026-12-10 12:00 Asia/Shanghai
    const now = new Date("2026-12-10T04:00:00.000Z");

    const account = makeAccount({
      billingDay: 12, // 2 days away (<= 3 days)
      pools: [
        makeNumericPool({
          id: "p-flow",
          remainingValue: 650,
          nextResetAt: "2026-12-11T16:00:00.000Z", // 1.5 days away (danger <= 2 days)
        }),
        makeNumericPool({
          id: "p-empty",
          poolKey: "cloud_credit",
          name: "Cloud 赠金",
          remainingValue: 0, // depleted -> no alert
          nextResetAt: "2026-12-11T16:00:00.000Z",
        }),
      ],
    });

    const alerts = computeAlerts([account], BASE_SETTINGS, now, TZ);
    expect(alerts).toHaveLength(2);

    const resetAlert = alerts.find((a) => a.kind === "reset_expiring");
    expect(resetAlert).toBeDefined();
    expect(resetAlert?.severity).toBe("danger");
    expect(resetAlert?.detail).toContain("650 Credits");

    const billingAlert = alerts.find((a) => a.kind === "billing_due");
    expect(billingAlert).toBeDefined();
    expect(billingAlert?.severity).toBe("warning");
    expect(billingAlert?.ecosystemTags).toEqual(["🛠️ 纯工具号"]);
    expect(billingAlert?.title).toContain("$19.99/月");
  });

  it("suppresses dismissed alerts for the current cycle and re-arms next cycle", () => {
    const now = new Date("2026-12-10T04:00:00.000Z");
    const account = makeAccount({
      billingDay: 12,
      billingAlertDismissedCycle: "2026-12",
      pools: [
        makeNumericPool({
          id: "p-flow",
          remainingValue: 500,
          nextResetAt: "2026-12-12T16:00:00.000Z", // 2026-12-13 in Asia/Shanghai -> cycle "2026-12"
          alertDismissedCycle: "2026-12",
        }),
      ],
    });

    expect(computeAlerts([account], BASE_SETTINGS, now, TZ)).toHaveLength(0);

    // Next month cycle 2027-01 re-arms automatically
    const janNow = new Date("2027-01-10T04:00:00.000Z");
    const janAccount: AccountDto = {
      ...account,
      pools: [
        {
          ...account.pools[0]!,
          nextResetAt: "2027-01-12T16:00:00.000Z",
        },
      ],
    };

    const janAlerts = computeAlerts([janAccount], BASE_SETTINGS, janNow, TZ);
    expect(janAlerts).toHaveLength(2);
  });

  it("respects updated settings thresholds", () => {
    const now = new Date("2026-12-10T04:00:00.000Z");
    const account = makeAccount({
      billingDay: 14, // 4 days away
      pools: [
        makeNumericPool({
          remainingValue: 300,
          nextResetAt: "2026-12-14T16:00:00.000Z", // ~4.5 days away
        }),
      ],
    });

    // With defaultResetAlertDays=2 and billingAlertDays=2 -> no alerts
    const strictAlerts = computeAlerts(
      [account],
      { ...BASE_SETTINGS, defaultResetAlertDays: 2, billingAlertDays: 2 },
      now,
      TZ,
    );
    expect(strictAlerts).toHaveLength(0);
  });
});
