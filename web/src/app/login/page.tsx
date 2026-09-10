import { portalGoogleUrl } from "@/lib/portal-session";
import { LoginForm } from "./login-form";

// A server component around the client form, for one reason: whether to offer
// "Continuer avec Google" depends on the environment (PORTAL_AUTH_SECRET and
// APP_ORIGIN), and the URL it points at needs the `next` parameter, so both are
// settled here and handed down. The form itself stays a client component and
// keeps reading `next` from window.location at submit time -- see login-form.tsx
// for why it does not use useSearchParams.

// Reads search params, so it renders per request rather than at build time.
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = Array.isArray(params.next) ? params.next[0] : params.next;

  return <LoginForm googleHref={portalGoogleUrl(next ?? "/")} />;
}
