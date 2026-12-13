import { NextResponse } from "next/server";
import { detectAgyCli } from "@/lib/collector/agy-cli";
import {
  detectLocalChrome,
  hasAccountLocalProfile,
} from "@/lib/collector/chrome-path";
import { readCollectorConfig } from "@/lib/collector/config";
import { getCollectorPublicState } from "@/lib/collector/engine";
import { ensureCollectorSchedulerStarted } from "@/lib/collector/scheduler";
import { applyDueResets } from "@/lib/quota/reset-engine";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    ensureCollectorSchedulerStarted();
    const availability = detectLocalChrome();
    const agyAvailability = detectAgyCli();
    const config = readCollectorConfig();
    const job = getCollectorPublicState();

    await applyDueResets(prisma);
    const accounts = await prisma.account.findMany({
      select: { id: true },
    });
    const boundAccountIds = accounts
      .filter((acc) => hasAccountLocalProfile(acc.id))
      .map((acc) => acc.id);

    return NextResponse.json({
      availability,
      agyAvailability,
      config,
      boundAccountIds,
      job,
    });
  } catch (error) {
    console.error("[api/collector/status GET] Failed:", error);
    return NextResponse.json(
      { error: "读取采集器状态失败" },
      { status: 500 },
    );
  }
}
