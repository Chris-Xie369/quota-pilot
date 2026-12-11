import { describe, expect, it } from "vitest";
import {
  computePaceInfo,
  percentageToStatus,
  resolvePoolPercentage,
  statusToPercentage,
} from "@/lib/quota/pace";
import { formatCompactCountdown, formatSyncAgo } from "@/lib/utils";

describe("percentage and status mapping", () => {
  it("maps status to default remaining percentages and back", () => {
    expect(statusToPercentage("full")).toBe(100);
    expect(statusToPercentage("half")).toBe(50);
    expect(statusToPercentage("low")).toBe(20);
    expect(statusToPercentage("limited")).toBe(0);

    expect(percentageToStatus(100)).toBe("full");
    expect(percentageToStatus(80)).toBe("full");
    expect(percentageToStatus(65)).toBe("half");
    expect(percentageToStatus(20)).toBe("low");
    expect(percentageToStatus(0)).toBe("limited");
  });

  it("resolves percentage for numeric and status pools with clamping", () => {
    expect(
      resolvePoolPercentage({
        mode: "numeric",
        status: null,
        percentage: null,
        remainingValue: 650,
        totalValue: 1000,
      }),
    ).toBe(65);

    expect(
      resolvePoolPercentage({
        mode: "status",
        status: "half",
        percentage: 72,
        remainingValue: null,
        totalValue: null,
      }),
    ).toBe(72);

    expect(
      resolvePoolPercentage({
        mode: "status",
        status: "low",
        percentage: null,
        remainingValue: null,
        totalValue: null,
      }),
    ).toBe(20);
  });
});

describe("computePaceInfo", () => {
  it("detects overburning, surplus, on_track, and missing/expired resets cleanly", () => {
    const now = new Date("2026-12-11T10:00:00.000Z");

    // 4h left in 5h window -> expected 80%; remaining 40% -> overburning
    const overburn = computePaceInfo(
      {
        mode: "status",
        status: "half",
        percentage: 40,
        remainingValue: null,
        totalValue: null,
        windowHours: 5,
        resetType: "rolling_cooldown",
        cooldownHours: 5,
        nextResetAt: "2026-12-11T14:00:00.000Z",
      },
      now,
    );
    expect(overburn.expectedRemainingPct).toBe(80);
    expect(overburn.state).toBe("overburning");
    expect(overburn.tooltip).toContain("按当前剩余时间参考应剩 80%");

    // 1h left in 5h window -> expected 20%; remaining 90% -> surplus
    const surplus = computePaceInfo(
      {
        mode: "status",
        status: "full",
        percentage: 90,
        remainingValue: null,
        totalValue: null,
        windowHours: 5,
        resetType: "rolling_cooldown",
        cooldownHours: 5,
        nextResetAt: "2026-12-11T11:00:00.000Z",
      },
      now,
    );
    expect(surplus.expectedRemainingPct).toBe(20);
    expect(surplus.state).toBe("surplus");

    // 2.5h left in 5h window -> expected 50%; remaining 50% -> on_track
    const onTrack = computePaceInfo(
      {
        mode: "status",
        status: "half",
        percentage: 50,
        remainingValue: null,
        totalValue: null,
        windowHours: 5,
        resetType: "rolling_cooldown",
        cooldownHours: 5,
        nextResetAt: "2026-12-11T12:30:00.000Z",
      },
      now,
    );
    expect(onTrack.expectedRemainingPct).toBe(50);
    expect(onTrack.state).toBe("on_track");

    // Expired or missing reset -> state "none", no NaN
    const expired = computePaceInfo(
      {
        mode: "status",
        status: "full",
        percentage: 100,
        remainingValue: null,
        totalValue: null,
        windowHours: 5,
        resetType: "rolling_cooldown",
        cooldownHours: 5,
        nextResetAt: "2026-12-11T09:00:00.000Z",
      },
      now,
    );
    expect(expired.state).toBe("none");
    expect(expired.expectedRemainingPct).toBe(0);
  });
});

describe("compact countdown and sync ago formatting", () => {
  it("formats compact countdowns and sync timestamps", () => {
    const now = new Date("2026-12-11T10:00:00.000Z");
    expect(formatCompactCountdown("2026-12-15T01:00:00.000Z", now)).toBe("3d15h");
    expect(formatCompactCountdown("2026-12-11T12:15:00.000Z", now)).toBe("2h15m");
    expect(formatCompactCountdown("2026-12-11T10:15:00.000Z", now)).toBe("15m");
    expect(formatCompactCountdown("2026-12-11T09:59:00.000Z", now)).toBe("到期");

    expect(formatSyncAgo("2026-12-11T09:59:30.000Z", now)).toBe("刚刚");
    expect(formatSyncAgo("2026-12-11T09:45:00.000Z", now)).toBe("15m前");
  });
});
