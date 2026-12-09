import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "backend-api",
    version: "v1",
    timestamp: new Date().toISOString(),
  });
}
