import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { mapAccountToDto, mapSettingToDto } from "@/lib/quota/mapper";
import { applyDueResets } from "@/lib/quota/reset-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const now = new Date();
    await applyDueResets(prisma, now);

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

    const payload = {
      schemaVersion: 1 as const,
      exportedAt: now.toISOString(),
      settings: {
        defaultResetAlertDays: mapSettingToDto(setting).defaultResetAlertDays,
        billingAlertDays: mapSettingToDto(setting).billingAlertDays,
        expiringSoonHours: mapSettingToDto(setting).expiringSoonHours,
      },
      accounts: accounts.map(mapAccountToDto),
    };

    const yyyymmdd = now.toISOString().slice(0, 10).replace(/-/g, "");

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="quotapilot-backup-${yyyymmdd}.json"`,
      },
    });
  } catch (error) {
    console.error("[api/backup/export GET] Failed:", error);
    return NextResponse.json({ error: "导出备份失败" }, { status: 500 });
  }
}
