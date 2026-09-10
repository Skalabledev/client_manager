"use client";

import { cn } from "cn";
import { useEffect, useState } from "react";

import { Logo } from "@/components/brand/logo";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Deliberately does not use useSearchParams: that forces a Suspense boundary,
 * and the form then renders as an empty fallback in the prerendered HTML —
 * a blank page until hydration. The `next` parameter is read from
 * window.location at submit time instead, when it is actually needed.
 *
 * `googleHref` is the one thing that has to come from the server: whether the
 * portal hand-off is configured is an environment question, and the page
 * (page.tsx) answers it and passes the finished URL down. Null means no button.
 */
export function LoginForm({ googleHref }: { googleHref: string | null }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // proxy.ts sends visitors here with ?error=sso when they came back from the
  // portal still unauthenticated — the hand-off is misconfigured, and this form
  // is the way in until it is fixed. Read in an effect for the same reason the
  // comment above gives for `next`: window does not exist on the server, and
  // seeding state from it would not match the prerendered HTML.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "sso") {
      setError("Session portail refusée — connectez-vous ici.");
    }
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      const res = await fetch("/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });

      if (res.ok) {
        const next = new URLSearchParams(window.location.search).get("next");
        // A full navigation, not a router push: the freshly set cookie has to
        // reach the proxy, and a client-side transition would not carry it
        // into the gated route's first request.
        // Relative-path check only — an absolute URL here would be an open
        // redirect straight off the login page.
        window.location.href =
          next?.startsWith("/") && !next.startsWith("//") ? next : "/";
        return;
      }

      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Connexion impossible");
    } catch {
      setError("Le serveur ne répond pas");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <div className="w-full max-w-[380px]">
        <Logo className="mb-10" />

        <div className="mb-6 border-t border-border pt-6">
          <p className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            Accès restreint
          </p>
          <p className="mt-2 text-[15px] leading-[1.55] text-muted-foreground">
            {googleHref
              ? "Cet espace contient les données de vos clients. Connectez-vous pour continuer."
              : "Cet espace contient les données de vos clients. Entrez le mot de passe pour continuer."}
          </p>
        </div>

        {/* Google first when it is on: it names a person, where the password
            names nobody. A plain anchor, not a Button — the target is the
            portal, another origin, and that has to be a document navigation.
            The whole Google flow happens over there; only the resulting
            session comes back. */}
        {googleHref ? (
          <>
            <a
              href={googleHref}
              className={cn(buttonVariants({ variant: "outline" }), "w-full")}
            >
              <GoogleMark />
              Continuer avec Google
            </a>
            <div className="my-6 flex items-center gap-4">
              <span className="h-px flex-1 bg-border" />
              <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
                ou avec le mot de passe
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>
          </>
        ) : null}

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="password">Mot de passe</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus={!googleHref}
              autoComplete="current-password"
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
          </div>

          {/* Reserved height so the button does not jump when an error appears. */}
          <div className="min-h-[18px]">
            {error ? (
              <p
                id="login-error"
                role="alert"
                className="font-mono text-[11px] tracking-[0.04em] text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={busy || !password}>
            {busy ? "Connexion…" : "Se connecter"}
          </Button>
        </form>

        {/* The sidebar carries the switch everywhere else; this is the one
            screen without a sidebar, so the choice has to live here too. */}
        <div className="mt-8 border-t border-border pt-4">
          <ThemeToggle />
        </div>
      </div>
    </main>
  );
}

// Google's four-colour "G", per their sign-in branding guidelines: the mark
// itself is never recoloured, whatever the theme.
function GoogleMark() {
  return (
    <svg role="img" aria-label="Google" viewBox="0 0 24 24" className="size-4">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.87c2.27-2.09 3.55-5.17 3.55-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.87-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.2 7.2 0 0 1 4.89 12c0-.8.14-1.57.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}
