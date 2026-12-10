import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import type { NextRequest } from "next/server";
const in_production = process.env.NEXT_PUBLIC_IN_PRODUCTION === "true";
export async function middleware(request: NextRequest) {
  if (["/login", "/privacy", "/terms"].includes(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  const actk = request.cookies.get("actk")?.value;
  const jwt = request.cookies.get("jwt")?.value;

  let response = NextResponse.next();
  if (!(await isAccessTokenValid(actk)) && jwt) {
    try {
      const refreshRes = await fetch(
        `${process.env.NEXT_PUBLIC_BACKEND_HOST}/api/auth/refresh`,
        {
          headers: {
            "Content-Type": "application/json",
            Cookie: `jwt=${jwt}`,
          },
          method: "GET",
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (refreshRes.ok) {
        const refreshData = await refreshRes.json();

        const cookieOptions = {
          httpOnly: in_production,
          maxAge: 24 * 60 * 60, // maxAge in middleware is in SECONDS, not milliseconds
          secure: in_production,
          sameSite: (in_production ? "none" : "lax") as "none" | "lax",
          domain: process.env.NEXT_PUBLIC_TOP_DOMAIN,
          path: "/",
        };
        request.cookies.set("actk", refreshData.actk);

        const requestHeaders = new Headers(request.headers);
        requestHeaders.set("Cookie", request.cookies.toString());

        response = NextResponse.next({
          request: {
            headers: requestHeaders,
          },
        });

        response.cookies.set("actk", refreshData.actk, cookieOptions);
      } else if ([401, 403].includes(refreshRes.status)) {
        const redirectResponse = NextResponse.redirect(
          new URL("/login", request.url),
        );
        return clearAuthCookies(redirectResponse);
      } else return unavailable();
    } catch {
      return unavailable();
    }
  }

  return response;
}
const unavailable = () => new NextResponse("Chat is temporarily unavailable. Reload this page to try again.", {
  status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
});
const clearAuthCookies = (response: NextResponse) => {
  const options = {
    httpOnly: in_production,
    secure: in_production,
    sameSite: in_production ? ("none" as const) : ("lax" as const),
    domain: process.env.NEXT_PUBLIC_TOP_DOMAIN || undefined,
    path: "/",
    expires: new Date(0),
  };

  response.cookies.set("actk", "", options);
  response.cookies.set("jwt", "", options);

  return response;
};
const isAccessTokenValid = async (token?: string) => {
  if (!token) return false;

  try {
    await jwtVerify(
      token,
      new TextEncoder().encode(process.env.ACCESS_TOKEN_KEY!),
    );

    return true;
  } catch {
    return false;
  }
};
// Ensure this runs on your page routes, but skips static files/images
export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
