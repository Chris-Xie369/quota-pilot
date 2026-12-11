import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelCollectorJob, startRefreshJob } from "@/lib/collector/engine";

export const dynamic = "force-dynamic";

const refreshBodySchema = z
  .object({
    accountId: z.string().uuid().optional(),
    cancel: z.boolean().optional(),
  })
  .optional();

export async function POST(request: Request) {
  try {
    let rawBody: unknown = undefined;
    try {
      const text = await request.text();
      if (text.trim()) rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "请求体需为有效 JSON" }, { status: 400 });
    }

    const parsed = refreshBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数错误" }, { status: 400 });
    }

    if (parsed.data?.cancel) {
      const job = await cancelCollectorJob();
      return NextResponse.json({ ok: true, job });
    }

    const result = startRefreshJob({
      accountId: parsed.data?.accountId ?? null,
    });

    if (!result.accepted) {
      return NextResponse.json(
        { ok: false, error: result.reason || "无法启动刷新任务", job: result.state },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { ok: true, job: result.state },
      { status: 202 },
    );
  } catch (error) {
    console.error("[api/collector/refresh POST] Failed:", error);
    return NextResponse.json(
      { error: "启动刷新任务失败" },
      { status: 500 },
    );
  }
}
