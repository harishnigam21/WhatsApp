import { cookies } from "next/headers";
import { NextRequest } from "next/server";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_HOST!;

async function handler(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  let usesCallCookie = false;
  let endsChatSession = false;
  let moderationRequest = false;
  let contactLookup = false;
  try {
    const { path } = await params;
    moderationRequest = path[0] === "api" && path[1] === "moderation";
    contactLookup = path.length === 3 && path[0] === "api" && path[1] === "contacts" && path[2] === "lookup";
    endsChatSession = req.method === "POST" && path.length === 3 &&
      path[0] === "api" && path[1] === "auth" && path[2] === "logout";
    if (endsChatSession && req.headers.get("X-Chat-Session-End") !== "1") {
      return Response.json({ message: "Invalid sign-out request." }, {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }
    usesCallCookie = path[0] === "api" && path[1] === "call" &&
      ((path[2] === "ice-servers" && path.length === 3) ||
       (path[2] === "history" && (path.length === 3 || path.length === 4)));
    if (path.some((part) => part === "." || part === "..")) {
      return Response.json({ message: "Invalid API path" }, {
        status: 400,
        headers: usesCallCookie ? { "Cache-Control": "no-store" } : undefined,
      });
    }
    const cookieStore = await cookies();
    const accessToken = cookieStore.get("actk")?.value;

    const publicRoutes = [
      "auth",
      "sync-session",
      "abort-sync-session",
      "import-sync-session",
    ];
    const isPublicRoute =
      path[0] === "api" &&
      (publicRoutes.includes(path[1]) || publicRoutes.includes(path[2]) ||
        (req.method === "POST" && path.length === 3 && path[1] === "users" && path[2] === "new"));
    if (!accessToken && !isPublicRoute) {
      return Response.json({ message: "Unauthorized" }, {
        status: 401,
        headers: usesCallCookie ? { "Cache-Control": "no-store" } : undefined,
      });
    }

    const targetUrl = new URL(
      `/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`,
      BACKEND_URL,
    );

    const headers = new Headers();

    if (endsChatSession) {
      const refreshToken = cookieStore.get("jwt")?.value;
      if (refreshToken) headers.set("Cookie", `jwt=${encodeURIComponent(refreshToken)}`);
      headers.set("X-Chat-Session-End", "1");
    } else if (usesCallCookie && accessToken) {
      headers.set("Cookie", `actk=${encodeURIComponent(accessToken)}`);
    } else {
      headers.set("Authorization", `Bearer ${accessToken}`);
    }

    const contentType = req.headers.get("content-type");

    if (contentType) {
      headers.set("Content-Type", contentType);
    }

    const response = await fetch(targetUrl, {
      method: req.method,
      headers,
      body:
        req.method !== "GET" && req.method !== "HEAD"
          ? await req.arrayBuffer()
          : undefined,
      cache: "no-store",
      signal: usesCallCookie || endsChatSession ? req.signal : undefined,
      redirect: usesCallCookie || endsChatSession ? "error" : undefined,
    });

    const responseHeaders = new Headers();
    const retryAfter = response.headers.get("Retry-After");
    if (retryAfter) responseHeaders.set("Retry-After", retryAfter);
    if (moderationRequest || contactLookup) responseHeaders.set("Cache-Control", "private, no-store");
    else if (usesCallCookie || endsChatSession) responseHeaders.set("Cache-Control", "no-store");
    const contentTypeRes = response.headers.get("Content-Type");
    if (contentTypeRes) {
      responseHeaders.set("Content-Type", contentTypeRes);
    }
    // Forward all cookies from backend
    const cookiesRes = response.headers.getSetCookie();
    cookiesRes.forEach((cookie) => {
      responseHeaders.append("Set-Cookie", cookie);
    });
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch (error) {
    if (!usesCallCookie && !endsChatSession) console.log(error);
    return Response.json({ message: "Internal server error" }, {
      status: 500,
      headers: usesCallCookie || endsChatSession ? { "Cache-Control": "no-store" } : undefined,
    });
  }
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
