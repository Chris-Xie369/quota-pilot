import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { mapSettingToDto } from "@/lib/quota/mapper";
import { updateSettingsSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET() {
  const setting = await prisma.appSetting.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      defaultResetAlertDays: 5,
      billingAlertDays: 3,
      expiringSoonHours: 3,
    },
  });

  return NextResponse.json({ settings: mapSettingToDto(setting) });
}

export async function PATCH(request: Request) {
  try {
    const body: unknown = await request.json();
    const parsed = updateSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数校验失败", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const updated = await prisma.appSetting.upsert({
      where: { id: "default" },
      update: {
        ...(input.defaultResetAlertDays !== undefined
          ? { defaultResetAlertDays: input.defaultResetAlertDays }
          : {}),
        ...(input.billingAlertDays !== undefined
          ? { billingAlertDays: input.billingAlertDays }
          : {}),
        ...(input.expiringSoonHours !== undefined
          ? { expiringSoonHours: input.expiringSoonHours }
          : {}),
      },
      create: {
        id: "default",
        defaultResetAlertDays: input.defaultResetAlertDays ?? 5,
        billingAlertDays: input.billingAlertDays ?? 3,
        expiringSoonHours: input.expiringSoonHours ?? 3,
      },
    });

    return NextResponse.json({ settings: mapSettingToDto(updated) });
  } catch (error) {
    console.error("[api/settings PATCH] Failed:", error);
    return NextResponse.json({ error: "保存设置失败" }, { status: 500 });
  }
}
