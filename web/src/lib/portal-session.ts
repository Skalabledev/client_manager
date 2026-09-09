import { createHmac, timingSafeEqual } from "node:crypto";

// Accepts a session minted by the Skalable portal (saas.skalable.fr), so that
// signing in there is enough to reach this dashboard.
//
// This verifies the portal's token; it never mints one. The portal owns the
// login form and the password. Everything here is read-only trust in a
// signature, which is why the shared secret must be exactly the portal's
// AUTH_SECRET -- a signed claim is worth nothing if it is checked against the
// wrong key.
//
// The token format is the portal's: `base64url(JSON).base64url(hmac-sha256)`
// over that first segment. It is duplicated rather than shared because the two
// apps live in different repositories with no common package; keep it in step
// with the portal's lib/auth.ts.

export const PORTAL_SESSION_COOKIE = "skalable_session";

/**
 * Query marker carried through one portal round trip, so a broken hand-off
 * cannot bounce a visitor back and forth forever. See proxy.ts.
 */
export const SSO_MARKER = "sso";

/**
 * Single sign-on is off unless a usable shared secret is configured. That is
 * deliberate: it means this code can ship before the environment is set, and
 * the dashboard behaves exactly as it did until the day the secret lands.
 */
function portalSecret(): string | null {
  const value = process.env.PORTAL_AUTH_SECRET;
  return value && value.length >= 32 ? value : null;
}

export function portalSsoEnabled(): boolean {
  return portalSecret() !== null;
}

type PortalSession = { user: string; exp: number };

export function verifyPortalSession(
  token: string | undefined,
  now = Date.now(),
): PortalSession | null {
  const key = portalSecret();
  if (!key || !token) return null;

  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;

  const body = token.slice(0, dot);
  const mac = token.slice(dot + 1);

  const expected = Buffer.from(
    createHmac("sha256", key).update(body).digest("base64url"),
  );
  const given = Buffer.from(mac);
  // timingSafeEqual throws on a length mismatch, and signature length is not a
  // secret, so compare lengths first.
  if (expected.length !== given.length) return null;
  if (!timingSafeEqual(expected, given)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as PortalSession;

    if (typeof parsed.user !== "string" || parsed.user.length === 0)
      return null;
    if (typeof parsed.exp !== "number" || parsed.exp * 1000 < now) return null;

    return parsed;
  } catch {
    return null;
  }
}

/**
 * Where to send an anonymous visitor, and how to get them back here.
 *
 * The return origin is configured rather than read off the request: behind
 * nginx the proxied scheme is a header, and guessing http:// would produce a
 * return URL the portal refuses (its allowlist compares whole origins). One
 * env var beats a subtle, silent downgrade.
 */
export function portalLoginUrl(requestUrl: URL): string {
  const loginUrl =
    process.env.PORTAL_LOGIN_URL || "https://saas.skalable.fr/login";
  const origin = process.env.APP_ORIGIN;

  const back = origin
    ? new URL(`${requestUrl.pathname}${requestUrl.search}`, origin)
    : new URL(requestUrl);
  back.searchParams.set(SSO_MARKER, "1");

  const url = new URL(loginUrl);
  url.searchParams.set("next", back.toString());
  return url.toString();
}
