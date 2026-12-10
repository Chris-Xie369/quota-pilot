import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { mapAccountToDto } from "@/lib/quota/mapper";
import { applyDueResets, getAppTimeZone } from "@/lib/quota/reset-engine";
import {
  buildOptionalTemplatePool,
} from "@/lib/templates/optional-pools";
import {
  buildCoreTemplatePools,
  type PoolSeedInput,
} from "@/lib/templates/plan-presets";
import { createAccountSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET() {
  await applyDueResets(prisma);

  const accounts = await prisma.account.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: {
      pools: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
    },
  });

  return NextResponse.json({
    accounts: accounts.map(mapAccountToDto),
  });
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    const parsed = createAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const now = new Date();
    const timeZone = getAppTimeZone();

    const maxAccount = await prisma.account.findFirst({
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    const nextSortOrder = (maxAccount?.sortOrder ?? -1) + 1;

    const poolMap = new Map<string, PoolSeedInput>();

    if (input.applyTemplate) {
      const corePools = buildCoreTemplatePools(
        input.planTier,
        input.billingDay,
        now,
        timeZone,
        { flowCreditsTotal: input.flowCreditsTotal },
      );
      for (const pool of corePools) {
        poolMap.set(pool.poolKey, pool);
      }
    }

    for (const optKey of input.enabledOptionalPoolKeys) {
      if (poolMap.has(optKey)) continue;
      const optPool = buildOptionalTemplatePool(
        optKey,
        input.planTier,
        now,
        timeZone,
      );
      if (optPool) {
        poolMap.set(optPool.poolKey, optPool);
      }
    }

    const created = await prisma.account.create({
      data: {
        name: input.name,
        emailHint: input.emailHint ?? null,
        chromeProfile: input.chromeProfile ?? null,
        colorTag: input.colorTag,
        planTier: input.planTier,
        ecosystemTagsJson: JSON.stringify(input.ecosystemTags),
        billingDay: input.billingDay ?? null,
        monthlyCost: input.monthlyCost ?? null,
        currency: input.currency ?? "USD",
        sortOrder: nextSortOrder,
        pools: {
          create: Array.from(poolMap.values()),
        },
      },
      include: {
        pools: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        },
      },
    });

    return NextResponse.json(
      { account: mapAccountToDto(created) },
      { status: 201 },
    );
  } catch (error) {
    console.error("[api/accounts POST] Failed:", error);
    return NextResponse.json({ error: "创建账号失败" }, { status: 500 });
  }
}
