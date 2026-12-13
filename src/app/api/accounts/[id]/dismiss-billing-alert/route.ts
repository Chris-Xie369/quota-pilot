import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getDaysUntilBillingInTimeZone } from "@/lib/quota/alerts";
import { mapAccountToDto } from "@/lib/quota/mapper";
import { applyDueResets, getAppTimeZone } from "@/lib/quota/reset-engine";

export const dynamic = "force-dynamic";

export async function PATCH(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    await applyDueResets(prisma);
    const existing = await prisma.account.findUnique({
      where: { id },
      include: {
        pools: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: "账号不存在" }, { status: 404 });
    }

    const cycleKey = existing.expiryDate ?? existing.renewalDate ?? getDaysUntilBillingInTimeZone(
      existing.billingDay ?? 1,
      new Date(),
      getAppTimeZone(),
    ).cycleKey;

    const updated = await prisma.account.update({
      where: { id },
      data: {
        billingAlertDismissedCycle: cycleKey,
      },
      include: {
        pools: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        },
      },
    });

    return NextResponse.json({
      account: mapAccountToDto(updated),
      cycleKey,
    });
  } catch (error) {
    console.error("[api/accounts/[id]/dismiss-billing-alert PATCH] Failed:", error);
    return NextResponse.json({ error: "忽略扣费提醒失败" }, { status: 500 });
  }
}
