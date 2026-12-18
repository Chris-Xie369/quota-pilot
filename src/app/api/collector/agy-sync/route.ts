import { NextResponse } from "next/server";
import { z } from "zod";
import { collectLocalAgyQuotas, detectAgyCli } from "@/lib/collector/agy-cli";
import { writeCollectorConfig } from "@/lib/collector/config";
import { applyDueResets } from "@/lib/quota/reset-engine";
import { prisma } from "@/lib/prisma";
import { applyBatchSyncToDatabase } from "@/lib/quota/sync-service";
import { syncQuotaBatchSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

const agySyncBodySchema = z
  .object({
    accountId: z.string().uuid().optional(),
    accountEmail: z.string().trim().email("请输入有效的 Google 邮箱").max(120).optional(),
    bindAsActive: z.boolean().optional().default(true),
  })
  .refine((v) => Boolean(v.accountId || v.accountEmail), {
    message: "请指定要同步的目标账号或输入对应的 Google 邮箱",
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
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数校验失败" },
        { status: 400 },
      );
    }

    const agy = detectAgyCli();
    if (!agy.available || !agy.agyPath) {
      return NextResponse.json(
        { error: agy.reason || "本机未找到 Antigravity CLI (agy)" },
        { status: 404 },
      );
    }

    let targetAccount = null;
    if (parsed.data.accountId) {
      await applyDueResets(prisma);
      targetAccount = await prisma.account.findUnique({
        where: { id: parsed.data.accountId },
      });
      if (!targetAccount) {
        return NextResponse.json({ error: "未找到目标账号" }, { status: 404 });
      }
    }

    const normalizedEmail = parsed.data.accountEmail?.trim().toLowerCase();
    const identity = targetAccount?.accountKey?.includes("@") ? targetAccount.accountKey : targetAccount?.emailHint;
    if (targetAccount && !identity?.includes("@")) {
      return NextResponse.json({ error: "请先为所选账号填写邮箱，以便核对本机登录身份" }, { status: 409 });
    }
    if (identity?.includes("@") && normalizedEmail && identity.trim().toLowerCase() !== normalizedEmail) {
      return NextResponse.json({ error: "所选 Antigravity 账号与邮箱不一致" }, { status: 409 });
    }
    const collected = await collectLocalAgyQuotas(agy.agyPath);
    if (!collected.ok) {
      return NextResponse.json(
        { error: collected.error || "读取 Antigravity 配额失败" },
        { status: 502 },
      );
    }

    const requestedEmail = normalizedEmail || identity?.trim().toLowerCase();
    if (!collected.email || requestedEmail !== collected.email) {
      return NextResponse.json({ error: "Antigravity 当前登录邮箱与所选账号不同，请重新选择" }, { status: 409 });
    }
    const parsedBatch = syncQuotaBatchSchema.parse({
      mode: "batch",
      accountKey: collected.email,
      source: "agy_cli",
      account: { emailHint: collected.email },
      syncStatus: "synced",
      syncError: null,
      pools: collected.pools,
    });

    const saved = await applyBatchSyncToDatabase(parsedBatch, {
      accountIdHint: targetAccount?.id ?? null,
    });

    if (parsed.data.bindAsActive) {
      writeCollectorConfig({ agyBoundAccountId: saved.account.id });
    }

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
