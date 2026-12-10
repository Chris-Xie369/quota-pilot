import { prisma } from "@/lib/prisma";
import { computeAlerts } from "@/lib/quota/alerts";
import { mapAccountToDto, mapSettingToDto } from "@/lib/quota/mapper";
import { computeRecommendations } from "@/lib/quota/recommender";
import { applyDueResets, getAppTimeZone } from "@/lib/quota/reset-engine";
import type { DashboardData } from "@/types/quota";

export async function loadDashboardData(): Promise<DashboardData> {
  const now = new Date();
  const timeZone = getAppTimeZone();
  await applyDueResets(prisma, now, timeZone);

  const [accounts, setting] = await Promise.all([
    prisma.account.findMany({
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      include: {
        pools: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        },
      },
    }),
    prisma.appSetting.upsert({
      where: { id: "default" },
      update: {},
      create: {
        id: "default",
        defaultResetAlertDays: 5,
        billingAlertDays: 3,
        expiringSoonHours: 3,
      },
    }),
  ]);

  const mappedAccounts = accounts.map(mapAccountToDto);
  const mappedSettings = mapSettingToDto(setting);

  return {
    accounts: mappedAccounts,
    recommendations: computeRecommendations(mappedAccounts, mappedSettings, now),
    alerts: computeAlerts(mappedAccounts, mappedSettings, now, timeZone),
    settings: mappedSettings,
    serverTime: now.toISOString(),
  };
}
