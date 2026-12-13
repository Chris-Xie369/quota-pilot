import { NextResponse } from "next/server";
import { applyDueResets } from "@/lib/quota/reset-engine";
import { prisma } from "@/lib/prisma";
import { getResetCycleKey } from "@/lib/quota/alerts";
import { mapPoolToDto } from "@/lib/quota/mapper";
import { getAppTimeZone } from "@/lib/quota/reset-engine";

export const dynamic = "force-dynamic";

export async function PATCH(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    await applyDueResets(prisma);
    const existing = await prisma.quotaPool.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "额度池不存在" }, { status: 404 });
    }

    const cycleKey = getResetCycleKey(
      existing.nextResetAt ?? new Date(),
      getAppTimeZone(),
    );

    const updated = await prisma.quotaPool.update({
      where: { id },
      data: {
        alertDismissedCycle: cycleKey,
      },
    });

    return NextResponse.json({
      pool: mapPoolToDto(updated),
      cycleKey,
    });
  } catch (error) {
    console.error("[api/pools/[id]/dismiss-alert PATCH] Failed:", error);
    return NextResponse.json({ error: "忽略预警失败" }, { status: 500 });
  }
}
