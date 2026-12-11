import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$).*)",
  ],
};

function isPublicPath(pathname: string): boolean {
  if (pathname === "/api/health") return true;
  if (
    pathname === "/api/v1/quota/sync" ||
    pathname.startsWith("/api/v1/quota/sync/")
  ) {
    return true;
  }
  if (pathname.startsWith("/api/auth/")) return true;
  if (pathname === "/manifest.webmanifest") return true;
  if (pathname === "/sw.js") return true;
  if (pathname === "/icon" || pathname.startsWith("/icon/")) return true;
  if (pathname.startsWith("/apple-icon")) return true;
  return false;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const expectedPasscode = process.env.APP_PASSCODE?.trim();

  if (!expectedPasscode) {
    if (pathname === "/unlock") {
      return NextResponse.next();
    }
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "服务端未配置 APP_PASSCODE" },
        { status: 503 },
      );
    }
    const url = new URL("/unlock?error=unconfigured", request.url);
    return NextResponse.redirect(url);
  }

  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isAuthenticated = await verifySessionToken(
    sessionToken,
    expectedPasscode,
  );

  if (pathname === "/unlock") {
    if (isAuthenticated) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (isAuthenticated) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "未授权，请先输入口令解锁" },
      { status: 401 },
    );
  }

  return NextResponse.redirect(new URL("/unlock", request.url));
}
