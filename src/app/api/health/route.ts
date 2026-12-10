import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      ok: true,
      db: "sqlite",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[api/health] Database check failed:", error);
    return NextResponse.json(
      {
        ok: false,
        db: "sqlite",
        error: "Database connection failed",
        timestamp: new Date().toISOString(),
      },
      { status: 500 },
    );
  }
}
