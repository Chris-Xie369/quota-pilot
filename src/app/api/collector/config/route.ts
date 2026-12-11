import { NextResponse } from "next/server";
import { z } from "zod";
import { writeCollectorConfig } from "@/lib/collector/config";

export const dynamic = "force-dynamic";

const collectorConfigSchema = z.object({
  autoRefreshEnabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(30).max(1440).optional(),
  includeCloudBilling: z.boolean().optional(),
  agyBoundAccountId: z.string().uuid().nullable().optional(),
});

export async function PATCH(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "请求体需为有效 JSON" }, { status: 400 });
    }

    const parsed = collectorConfigSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "采集设置校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const config = writeCollectorConfig(parsed.data);
    return NextResponse.json({ ok: true, config });
  } catch (error) {
    console.error("[api/collector/config PATCH] Failed:", error);
    return NextResponse.json(
      { error: "保存采集设置失败" },
      { status: 500 },
    );
  }
}
