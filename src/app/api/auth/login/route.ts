import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
  verifyPasscode,
} from "@/lib/auth";
import { loginSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const expectedPasscode = process.env.APP_PASSCODE?.trim();
    if (!expectedPasscode) {
      return NextResponse.json(
        { error: "服务端未配置 APP_PASSCODE，请先在环境变量中设置访问口令" },
        { status: 503 },
      );
    }

    const body: unknown = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "请输入访问口令" },
        { status: 400 },
      );
    }

    if (!verifyPasscode(parsed.data.passcode, expectedPasscode)) {
      return NextResponse.json(
        { error: "口令错误，请重新输入" },
        { status: 401 },
      );
    }

    const token = await signSessionToken(expectedPasscode);
    const response = NextResponse.json({ ok: true });
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return response;
  } catch (error) {
    console.error("[api/auth/login POST] Failed:", error);
    return NextResponse.json({ error: "解锁验证失败" }, { status: 500 });
  }
}
