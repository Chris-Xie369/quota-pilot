import { describe, expect, it } from "vitest";
import {
  computeCooldownReset,
  computeInitialNextResetAt,
  computeNextDailyReset,
  computeNextMonthlyReset,
  evaluatePoolReset,
  getZonedParts,
} from "@/lib/quota/reset-engine";

const TZ = "Asia/Shanghai";

describe("reset-engine pure calculations", () => {
  it("expires a dated grant without refilling its face value", () => {
    const patch = evaluatePoolReset({
      id:"grant", poolKey:"cloud_grant_20270102_usd", mode:"numeric", status:null,
      totalValue:10,remainingValue:7.22,resetType:"manual",dailyResetTime:null,
      resetDayOfMonth:null,nextResetAt:new Date("2027-01-02"),
    }, new Date("2027-01-03"), TZ);
    expect(patch).toMatchObject({remainingValue:null,percentage:null,nextResetAt:null});
  });
  it("clears a stale balance instead of inventing a full quota when total is unknown", () => {
    const patch = evaluatePoolReset({
      id: "credits", mode: "numeric", status: null, totalValue: null, remainingValue: 37,
      resetType: "manual", dailyResetTime: null, resetDayOfMonth: null,
      nextResetAt: new Date("2026-11-15"),
    }, new Date("2026-11-16"), TZ);
    expect(patch).toMatchObject({ percentage: null, remainingValue: null, nextResetAt: null });
  });
  it("returns null when pool is not due yet or has no nextResetAt", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");

    expect(
      evaluatePoolReset(
        {
          id: "p1",
          mode: "status",
          status: "limited",
          remainingValue: null,
          totalValue: null,
          resetType: "rolling_cooldown",
          dailyResetTime: null,
          resetDayOfMonth: null,
          nextResetAt: null,
        },
        now,
        TZ,
      ),
    ).toBeNull();

    expect(
      evaluatePoolReset(
        {
          id: "p2",
          mode: "status",
          status: "limited",
          remainingValue: null,
          totalValue: null,
          resetType: "rolling_cooldown",
          dailyResetTime: null,
          resetDayOfMonth: null,
          nextResetAt: new Date("2026-12-10T10:05:00.000Z"),
        },
        now,
        TZ,
      ),
    ).toBeNull();
  });

  it("resets due rolling_cooldown status pool to full and clears nextResetAt", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const patch = evaluatePoolReset(
      {
        id: "p3",
        mode: "status",
        status: "limited",
        remainingValue: null,
        totalValue: null,
        resetType: "rolling_cooldown",
        dailyResetTime: null,
        resetDayOfMonth: null,
        nextResetAt: new Date("2026-12-10T10:00:00.000Z"),
      },
      now,
      TZ,
    );

    expect(patch).toEqual({
      status: "full",
      percentage: 100,
      nextResetAt: null,
      lastUpdatedBy: "auto_reset",
    });
  });

  it("resets due daily numeric pool and advances nextResetAt to next daily occurrence", () => {
    // 2026-12-10 16:30:00 UTC = 2026-12-11 00:30:00 Asia/Shanghai
    const now = new Date("2026-12-10T16:30:00.000Z");
    const patch = evaluatePoolReset(
      {
        id: "p4",
        mode: "numeric",
        status: null,
        remainingValue: 1,
        totalValue: 5,
        resetType: "daily",
        dailyResetTime: "00:00",
        resetDayOfMonth: null,
        nextResetAt: new Date("2026-12-10T16:00:00.000Z"),
      },
      now,
      TZ,
    );

    expect(patch).not.toBeNull();
    expect(patch?.remainingValue).toBe(5);
    expect(patch?.alertDismissedCycle).toBeNull();
    expect(patch?.lastUpdatedBy).toBe("auto_reset");

    const nextParts = getZonedParts(patch!.nextResetAt!, TZ);
    expect(nextParts).toMatchObject({
      year: 2026,
      month: 12,
      day: 12,
      hour: 0,
      minute: 0,
    });
  });

  it("resets due monthly_day numeric pool and clamps day 31 to February 28/29", () => {
    // 2026-01-31 16:30 UTC = 2026-02-01 00:30 Asia/Shanghai
    const now = new Date("2026-01-31T16:30:00.000Z");
    const patch = evaluatePoolReset(
      {
        id: "p5",
        mode: "numeric",
        status: null,
        remainingValue: 120,
        totalValue: 1000,
        resetType: "monthly_day",
        dailyResetTime: null,
        resetDayOfMonth: 31,
        nextResetAt: new Date("2026-01-31T16:00:00.000Z"),
      },
      now,
      TZ,
    );

    expect(patch).not.toBeNull();
    expect(patch?.remainingValue).toBe(1000);
    expect(patch?.alertDismissedCycle).toBeNull();
    expect(patch?.lastUpdatedBy).toBe("auto_reset");

    const nextParts = getZonedParts(patch!.nextResetAt!, TZ);
    expect(nextParts).toMatchObject({
      year: 2026,
      month: 2,
      day: 28,
      hour: 0,
      minute: 0,
    });
  });

  it("resets due manual pool and clears nextResetAt", () => {
    const now = new Date("2026-12-10T10:00:00.000Z");
    const patch = evaluatePoolReset(
      {
        id: "p6",
        mode: "numeric",
        status: null,
        remainingValue: 20,
        totalValue: 100,
        resetType: "manual",
        dailyResetTime: null,
        resetDayOfMonth: null,
        nextResetAt: new Date("2026-12-10T09:00:00.000Z"),
      },
      now,
      TZ,
    );

    expect(patch).toEqual({
      remainingValue: 100,
      percentage: 100,
      nextResetAt: null,
      alertDismissedCycle: null,
      lastUpdatedBy: "auto_reset",
    });
  });

  it("computes initial nextResetAt across all 4 reset types and cooldown", () => {
    // 2026-12-10 02:00 UTC = 2026-12-10 10:00 Asia/Shanghai
    const now = new Date("2026-12-10T02:00:00.000Z");

    expect(
      computeInitialNextResetAt({ resetType: "rolling_cooldown" }, now, TZ),
    ).toBeNull();
    expect(computeInitialNextResetAt({ resetType: "manual" }, now, TZ)).toBeNull();

    const daily = computeNextDailyReset("18:30", now, TZ);
    expect(getZonedParts(daily, TZ)).toMatchObject({
      year: 2026,
      month: 12,
      day: 10,
      hour: 18,
      minute: 30,
    });

    const monthly = computeNextMonthlyReset(15, now, TZ);
    expect(getZonedParts(monthly, TZ)).toMatchObject({
      year: 2026,
      month: 12,
      day: 15,
      hour: 0,
      minute: 0,
    });

    const cooldown = computeCooldownReset(5, now);
    expect(cooldown.getTime() - now.getTime()).toBe(5 * 3_600_000);
  });
});
