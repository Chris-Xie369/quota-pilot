import { describe, expect, it } from "vitest";
import {
  backupPayloadSchema,
  syncQuotaBatchSchema,
  syncQuotaSchema,
} from "@/lib/validators";

describe("V2 sync and backup Zod validators", () => {
  it("accepts both V1 single-pool sync and percentage field", () => {
    expect(
      syncQuotaSchema.safeParse({
        accountName: "主号",
        poolKey: "ag_gemini",
        status: "limited",
      }).success,
    ).toBe(true);

    expect(
      syncQuotaSchema.safeParse({
        accountName: "主号",
        poolKey: "ag_gemini",
        percentage: 65,
      }).success,
    ).toBe(true);
  });

  it("accepts V2 batch sync payload with partial omitted fields and offset datetimes", () => {
    const res = syncQuotaBatchSchema.safeParse({
      mode: "batch",
      accountKey: "work@gmail.com",
      source: "chrome_extension",
      account: {
        defaultName: "主号",
        planTier: "AI Pro",
        // monthlyCost & billingDay omitted (e.g. Play/Apple billing)
      },
      pools: [
        {
          poolKey: "flow_credits",
          mode: "numeric",
          remainingValue: 850,
          totalValue: 1000,
          nextResetAt: "2027-01-11T00:00:00.000+08:00",
        },
        {
          poolKey: "ag_gemini_7d",
          category: "antigravity",
          name: "Antigravity · Gemini 7d",
          mode: "status",
          percentage: 98,
          windowHours: 168,
          windowLabel: "7d",
        },
      ],
    });
    expect(res.success).toBe(true);
  });

  it("accepts both V1 (schemaVersion 1) and V2 (schemaVersion 2) backup payloads", () => {
    const v1 = backupPayloadSchema.safeParse({
      schemaVersion: 1,
      accounts: [
        {
          name: "主号",
          planTier: "AI Pro",
          pools: [
            {
              category: "gemini",
              layer: "core",
              enabled: true,
              name: "Gemini 网页端",
              poolKey: "gemini_web",
              mode: "status",
              status: "full",
              resetType: "rolling_cooldown",
            },
          ],
        },
      ],
    });
    expect(v1.success).toBe(true);

    const v2 = backupPayloadSchema.safeParse({
      schemaVersion: 2,
      accounts: [
        {
          accountKey: "work@gmail.com",
          name: "主号",
          planTier: "AI Pro",
          syncStatus: "synced",
          lastSyncedAt: "2026-12-11T10:00:00.000Z",
          pools: [
            {
              category: "gemini",
              layer: "core",
              enabled: true,
              name: "Gemini 网页端",
              poolKey: "gemini_web",
              mode: "status",
              status: "half",
              percentage: 65,
              windowHours: 5,
              windowLabel: "5h",
              resetType: "rolling_cooldown",
            },
          ],
        },
      ],
    });
    expect(v2.success).toBe(true);
  });
});
