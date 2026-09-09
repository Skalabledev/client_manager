import { type NextRequest, NextResponse } from "next/server";

import { isValidSessionToken, SESSION_COOKIE } from "@/lib/session";

// Every request passes through here before any route renders, which is what
// makes this a complete gate rather than a per-page check somebody can forget
// to add. It replaces the nginx basic-auth prompt.
//
// /api/* matters as much as the pages: next.config.ts rewrites it to the
// Trust API, which has no authentication of its own. Proxy runs before those
// rewrites, so this is the thing standing in front of the whole client base.

const PUBLIC_PATHS = ["/login", "/auth/login", "/auth/logout"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return NextResponse.next();
  }

  let authenticated = false;
  try {
    authenticated = isValidSessionToken(
      request.cookies.get(SESSION_COOKIE)?.value,
    );
  } catch {
    // A missing or too-short SESSION_SECRET throws. Treat that as "nobody is
    // authenticated" rather than letting the request through.
    authenticated = false;
  }

  if (authenticated) return NextResponse.next();

  // An unauthenticated XHR should get a status its caller can act on, not an
  // HTML login page parsed as JSON.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next's own assets and the favicon. Listing exclusions
  // rather than inclusions means a new route is gated by default.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
