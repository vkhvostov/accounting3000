import { NextResponse } from "next/server";

import { getSystemStatus } from "@/lib/server/status";

export const dynamic = "force-dynamic";

/** Health and backup status endpoint for Docker HEALTHCHECK, Tailscale monitoring, and `/status`. */
export async function GET() {
  const report = await getSystemStatus();
  const statusCode = report.status === "down" ? 503 : 200;
  return NextResponse.json(report, {
    status: statusCode,
    headers: { "Cache-Control": "no-store" },
  });
}
