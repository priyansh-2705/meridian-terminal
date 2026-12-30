import { NextRequest, NextResponse } from "next/server";

async function proxy(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const host = req.headers.get("host") || "";
  const isLoopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const hostname = host.toLowerCase().replace(/:\d+$/, "");
  const isTailscale =
    process.env.ALLOW_TAILSCALE === "1" &&
    !!hostname &&
    (hostname === process.env.TAILSCALE_IP ||
      hostname === process.env.MERIDIAN_HTTPS_HOST?.toLowerCase());
  if (!isLoopback && !isTailscale)
    return NextResponse.json(
      { detail: "Local workspace access required" },
      { status: 403 },
    );
  const origin = req.headers.get("origin");
  if (
    req.method === "POST" &&
    origin &&
    new URL(origin).host !== req.headers.get("host")
  )
    return NextResponse.json(
      { detail: "Cross-origin request denied" },
      { status: 403 },
    );
  const { path } = await params;
  if (
    ((path[0] === "connections" && path[1] === "groww") ||
      path[0] === "upstox") &&
    req.headers.get("sec-fetch-site") === "cross-site"
  )
    return NextResponse.json(
      { detail: "Cross-site request denied" },
      { status: 403 },
    );
  if (path.some((p) => !p.match(/^[a-zA-Z0-9_-]+$/)))
    return new Response(null, { status: 400 });
  const base = process.env.API_ORIGIN || "http://127.0.0.1:8000";
  const upstoxSession = req.headers.get("x-upstox-session") || "";
  const forwardHeaders: Record<string, string> = {
    "Content-Type": req.headers.get("content-type") || "application/json",
    "X-Terminal-Token": process.env.TERMINAL_API_TOKEN || "",
  };
  if (upstoxSession) forwardHeaders["X-Upstox-Session"] = upstoxSession;
  try {
    const response = await fetch(
      base + "/" + path.join("/") + req.nextUrl.search,
      {
        method: req.method,
        cache: "no-store",
        redirect: "error",
        headers: forwardHeaders,
        body: req.method === "POST" ? await req.text() : undefined,
        signal: AbortSignal.timeout(40000),
      },
    );
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { detail: "Market service unavailable. Check the local API connection." },
      { status: 503 },
    );
  }
}
export { proxy as GET, proxy as POST };
