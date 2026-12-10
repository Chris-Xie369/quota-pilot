import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { reorderAccountsSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  try {
    const body: unknown = await request.json();
    const parsed = reorderAccountsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { orderedIds } = parsed.data;
    await prisma.$transaction(
      orderedIds.map((id, index) =>
        prisma.account.update({
          where: { id },
          data: { sortOrder: index },
        }),
      ),
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[api/accounts/reorder PATCH] Failed:", error);
    return NextResponse.json({ error: "排序保存失败" }, { status: 500 });
  }
}
