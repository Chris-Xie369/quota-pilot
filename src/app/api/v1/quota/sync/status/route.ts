import { NextResponse } from "next/server";
import { verifySyncApiKey } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const expectedKey = process.env.SYNC_API_KEY?.trim();
    if (!expectedKey) {
      return NextResponse.json(
        { error: "服务端未配置 SYNC_API_KEY" },
        { status: 503 },
      );
    }

    const providedKey = request.headers.get("x-api-key");
    if (!verifySyncApiKey(providedKey, expectedKey)) {
      return NextResponse.json(
        { error: "无效或缺失 X-API-Key" },
        { status: 401 },
      );
    }

    const accountCount = await prisma.account.count();
    return NextResponse.json({
      ok: true,
      serverTime: new Date().toISOString(),
      accountCount,
    });
  } catch (error) {
    console.error("[api/v1/quota/sync/status GET] Failed:", error);
    return NextResponse.json({ error: "同步状态检查失败" }, { status: 500 });
  }
}
