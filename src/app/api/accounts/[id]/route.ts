import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { mapAccountToDto } from "@/lib/quota/mapper";
import { applyDueResets, getAppTimeZone } from "@/lib/quota/reset-engine";
import {
  buildOptionalTemplatePool,
  OPTIONAL_POOL_TEMPLATES,
} from "@/lib/templates/optional-pools";
import { updateAccountSchema } from "@/lib/validators";
import type { PlanTier } from "@/types/quota";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = updateAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    await applyDueResets(prisma);
    const existing = await prisma.account.findUnique({
      where: { id },
      include: { pools: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "账号不存在" }, { status: 404 });
    }

    const input = parsed.data;
    const nextPlanTier = (input.planTier ?? existing.planTier) as PlanTier;
    const now = new Date();
    const timeZone = getAppTimeZone();

    const updated = await prisma.$transaction(async (tx) => {
      await tx.account.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.emailHint !== undefined ? { emailHint: input.emailHint } : {}),
          ...(input.chromeProfile !== undefined
            ? { chromeProfile: input.chromeProfile }
            : {}),
          ...(input.colorTag !== undefined ? { colorTag: input.colorTag } : {}),
          ...(input.planTier !== undefined ? { planTier: input.planTier } : {}),
          ...(input.ecosystemTags !== undefined
            ? { ecosystemTagsJson: JSON.stringify(input.ecosystemTags) }
            : {}),
          renewalDate: input.renewalDate,
          expiryDate: input.expiryDate,
          ...(input.billingDay !== undefined
            ? { billingDay: input.billingDay }
            : {}),
          ...(input.monthlyCost !== undefined
            ? { monthlyCost: input.monthlyCost }
            : {}),
          ...(input.currency !== undefined ? { currency: input.currency } : {}),
        },
      });

      if (input.enabledOptionalPoolKeys !== undefined) {
        const enabledSet = new Set(input.enabledOptionalPoolKeys);
        const existingByKey = new Map(
          existing.pools.map((pool) => [pool.poolKey, pool]),
        );

        for (const tpl of OPTIONAL_POOL_TEMPLATES) {
          const shouldEnable = enabledSet.has(tpl.poolKey);
          const existingPool = existingByKey.get(tpl.poolKey);

          if (existingPool) {
            if (existingPool.enabled !== shouldEnable) {
              await tx.quotaPool.update({
                where: { id: existingPool.id },
                data: { enabled: shouldEnable },
              });
            }
          } else if (shouldEnable) {
            const newPool = buildOptionalTemplatePool(
              tpl.poolKey,
              nextPlanTier,
              now,
              timeZone,
            );
            if (newPool) {
              await tx.quotaPool.create({
                data: {
                  accountId: id,
                  ...newPool,
                },
              });
            }
          }
        }
      }

      return tx.account.findUniqueOrThrow({
        where: { id },
        include: {
          pools: {
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          },
        },
      });
    });

    return NextResponse.json({ account: mapAccountToDto(updated) });
  } catch (error) {
    console.error("[api/accounts/[id] PATCH] Failed:", error);
    return NextResponse.json({ error: "更新账号失败" }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    await applyDueResets(prisma);
    const existing = await prisma.account.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "账号不存在" }, { status: 404 });
    }

    await prisma.account.delete({ where: { id } });
    return NextResponse.json({ ok: true, id });
  } catch (error) {
    console.error("[api/accounts/[id] DELETE] Failed:", error);
    return NextResponse.json({ error: "删除账号失败" }, { status: 500 });
  }
}
