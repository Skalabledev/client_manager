import { type NextRequest, NextResponse } from "next/server";
import {
  grantsThisTool,
  PORTAL_SESSION_COOKIE,
  portalDeniedUrl,
  portalLoginUrl,
  portalSsoEnabled,
  SSO_MARKER,
  verifyPortalSession,
} from "@/lib/portal-session";
import { isValidSessionToken, SESSION_COOKIE } from "@/lib/session";

// Every request passes through here before any route renders, which is what
// makes this a complete gate rather than a per-page check somebody can forget
// to add. It replaces the nginx basic-auth prompt.
//
// /api/* matters as much as the pages: next.config.ts rewrites it to the
// Trust API, which has no authentication of its own. Proxy runs before those
// rewrites, so this is the thing standing in front of the whole client base.
//
// Two things can authenticate a visitor now:
//   1. a session from the Skalable portal -- the normal path, and the reason
//      signing in at saas.skalable.fr is enough to reach this dashboard;
//   2. this dashboard's own cookie from /login, kept as break-glass so a
//      portal outage cannot lock every tool at once.
// The local check runs first only because it is cheaper, not because it ranks.

// /agent/mcp is the assistant's own subprocess calling back for its tools. It
// has no cookie; it authenticates with a per-turn secret and is refused
// outright when it arrives through nginx — see the route.
const PUBLIC_PATHS = ["/login", "/auth/login", "/auth/logout", "/agent/mcp"];

// Prefixes only ever called from JavaScript, never navigated to. They get a
// JSON status instead of a redirect to the login page.
const XHR_PREFIXES = ["/api/", "/mailbox/", "/agent/"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return NextResponse.next();
  }

  const isXhr = XHR_PREFIXES.some((p) => pathname.startsWith(p));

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

  // A portal session is only good here if it also *grants* this tool. That
  // check has to live at the tool: the portal filtering its launcher decides
  // what is drawn, and anyone can type this hostname instead.
  const portal = verifyPortalSession(
    request.cookies.get(PORTAL_SESSION_COOKIE)?.value,
  );
  const granted = grantsThisTool(portal);

  if (!authenticated) authenticated = granted;

  // Did this request arrive back from a portal round trip?
  const returned = request.nextUrl.searchParams.has(SSO_MARKER);

  if (authenticated) {
    // Drop the marker, so it does not stick to every deep link that was ever
    // reached by way of the portal.
    if (returned) {
      const clean = request.nextUrl.clone();
      clean.searchParams.delete(SSO_MARKER);
      return NextResponse.redirect(clean);
    }
    return NextResponse.next();
  }

  // Signed in at the portal, but not entitled to this dashboard. This is a
  // different answer from "not signed in", and it matters: sending them to the
  // portal's login would find a perfectly good session and send them straight
  // back, forever. Send them to the launcher, which shows what they can open.
  if (portal && !granted) {
    if (isXhr) {
      return NextResponse.json(
        { error: "Accès non autorisé" },
        { status: 403 },
      );
    }
    return NextResponse.redirect(portalDeniedUrl());
  }

  // An unauthenticated XHR should get a status its caller can act on, not an
  // HTML login page parsed as JSON -- and never a cross-origin redirect.
  if (isXhr) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  // Normal path: hand the visitor to the portal, which owns the login form.
  //
  // Unless we have already been there. Coming back from the portal still
  // anonymous means the hand-off is broken -- almost always PORTAL_AUTH_SECRET
  // not matching the portal's AUTH_SECRET. Bouncing again would loop forever,
  // so fall through to the local login, which still works.
  if (portalSsoEnabled() && !returned) {
    return NextResponse.redirect(portalLoginUrl(request.nextUrl));
  }

  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
  if (returned) login.searchParams.set("error", "sso");
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except Next's own assets and the favicon. Listing exclusions
  // rather than inclusions means a new route is gated by default.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
