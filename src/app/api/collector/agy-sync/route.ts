import { NextResponse } from "next/server";
import { z } from "zod";
import { collectLocalAgyQuotas, detectAgyCli } from "@/lib/collector/agy-cli";
import { writeCollectorConfig } from "@/lib/collector/config";
import { prisma } from "@/lib/prisma";
import { applyBatchSyncToDatabase } from "@/lib/quota/sync-service";

export const dynamic = "force-dynamic";

const agySyncBodySchema = z.object({
  accountId: z.string().uuid(),
  bindAsActive: z.boolean().optional().default(true),
});

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "请求体需为有效 JSON" }, { status: 400 });
    }

    const parsed = agySyncBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数校验失败" }, { status: 400 });
    }

    const agy = detectAgyCli();
    if (!agy.available || !agy.agyPath) {
      return NextResponse.json(
        { error: agy.reason || "本机未找到 Antigravity CLI (agy)" },
        { status: 404 },
      );
    }

    const account = await prisma.account.findUnique({
      where: { id: parsed.data.accountId },
    });
    if (!account) {
      return NextResponse.json({ error: "未找到目标账号" }, { status: 404 });
    }

    const collected = await collectLocalAgyQuotas(agy.agyPath);
    if (!collected.ok) {
      return NextResponse.json(
        { error: collected.error || "读取 Antigravity 配额失败" },
        { status: 502 },
      );
    }

    if (parsed.data.bindAsActive) {
      writeCollectorConfig({ agyBoundAccountId: account.id });
    }

    const saved = await applyBatchSyncToDatabase(
      {
        mode: "batch",
        accountKey:
          account.accountKey ||
          account.emailHint ||
          `account:${account.id}`,
        source: "agy_cli",
        syncStatus: "synced",
        syncError: null,
        pools: collected.pools,
      },
      { accountIdHint: account.id },
    );

    return NextResponse.json({
      ok: true,
      summary: collected.summary,
      account: saved.account,
    });
  } catch (error) {
    console.error("[api/collector/agy-sync POST] Failed:", error);
    return NextResponse.json(
      { error: "同步本机 Antigravity 配额失败" },
      { status: 500 },
    );
  }
}
