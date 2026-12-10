import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { loadDashboardData } from "@/lib/quota/dashboard-loader";
import { applyDueResets } from "@/lib/quota/reset-engine";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const result = await applyDueResets(prisma);
    const dashboard = await loadDashboardData();
    return NextResponse.json({
      ...result,
      dashboard,
    });
  } catch (error) {
    console.error("[api/pools/auto-reset POST] Failed:", error);
    return NextResponse.json({ error: "自动复位检查失败" }, { status: 500 });
  }
}
