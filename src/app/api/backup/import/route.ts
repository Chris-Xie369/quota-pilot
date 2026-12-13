import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { loadDashboardData } from "@/lib/quota/dashboard-loader";
import { backupPayloadSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "无效的 JSON 文件内容" }, { status: 400 });
    }

    const parsed = backupPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "备份文件格式校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const payload = parsed.data;
    let poolsImported = 0;

    await prisma.$transaction(async (tx) => {
      await tx.quotaPool.deleteMany();
      await tx.account.deleteMany();

      if (payload.settings) {
        await tx.appSetting.upsert({
          where: { id: "default" },
          update: {
            defaultResetAlertDays: payload.settings.defaultResetAlertDays,
            billingAlertDays: payload.settings.billingAlertDays,
            expiringSoonHours: payload.settings.expiringSoonHours,
          },
          create: {
            id: "default",
            defaultResetAlertDays: payload.settings.defaultResetAlertDays,
            billingAlertDays: payload.settings.billingAlertDays,
            expiringSoonHours: payload.settings.expiringSoonHours,
          },
        });
      }

      for (const acc of payload.accounts) {
        poolsImported += acc.pools.length;
        await tx.account.create({
          data: {
            ...(acc.id ? { id: acc.id } : {}),
            accountKey: acc.accountKey ?? null,
            name: acc.name,
            emailHint: acc.emailHint ?? null,
            chromeProfile: acc.chromeProfile ?? null,
            colorTag: acc.colorTag,
            planTier: acc.planTier,
            ecosystemTagsJson: JSON.stringify(acc.ecosystemTags),
            renewalDate: acc.renewalDate,
            expiryDate: acc.expiryDate,
            billingDay: acc.billingDay ?? null,
            monthlyCost: acc.monthlyCost ?? null,
            currency: acc.currency ?? "USD",
            billingProvider: acc.billingProvider ?? null,
            billingAlertDismissedCycle: acc.billingAlertDismissedCycle ?? null,
            lastSyncedAt: acc.lastSyncedAt ? new Date(acc.lastSyncedAt) : null,
            syncStatus: acc.syncStatus ?? "manual",
            lastSyncError: acc.lastSyncError ?? null,
            sortOrder: acc.sortOrder,
            pools: {
              create: acc.pools.map((pool) => ({
                ...(pool.id ? { id: pool.id } : {}),
                category: pool.category,
                layer: pool.layer,
                enabled: pool.enabled,
                name: pool.name,
                poolKey: pool.poolKey,
                mode: pool.mode,
                status: pool.status ?? null,
                percentage: pool.percentage ?? null,
                remainingValue: pool.remainingValue ?? null,
                totalValue: pool.totalValue ?? null,
                unit: pool.unit ?? null,
                quickStep: pool.quickStep ?? null,
                quickStepSecondary: pool.quickStepSecondary ?? null,
                resetType: pool.resetType,
                cooldownHours: pool.cooldownHours ?? null,
                dailyResetTime: pool.dailyResetTime ?? null,
                resetDayOfMonth: pool.resetDayOfMonth ?? null,
                windowHours: pool.windowHours ?? null,
                windowLabel: pool.windowLabel ?? null,
                nextResetAt: pool.nextResetAt ? new Date(pool.nextResetAt) : null,
                alertDaysBeforeReset: pool.alertDaysBeforeReset,
                alertDismissedCycle: pool.alertDismissedCycle ?? null,
                sortOrder: pool.sortOrder,
                lastUpdatedBy: pool.lastUpdatedBy,
              })),
            },
          },
        });
      }
    }, { timeout: 30_000, maxWait: 10_000 });

    const dashboard = await loadDashboardData();
    return NextResponse.json({
      ok: true,
      accountsImported: payload.accounts.length,
      poolsImported,
      dashboard,
    });
  } catch (error) {
    console.error("[api/backup/import POST] Failed:", error);
    return NextResponse.json({ error: "导入还原失败" }, { status: 500 });
  }
}
