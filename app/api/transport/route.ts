import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export function GET() {
  const url = new URL(process.env.API_ORIGIN || "http://127.0.0.1:8000");
  const local = ["127.0.0.1", "localhost"].includes(url.hostname);
  return NextResponse.json(
    { localPort: local ? url.port || "80" : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
